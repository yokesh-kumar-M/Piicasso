import { database } from "./database.mjs";
import { factors } from "./factors.mjs";
import { createHash, randomBytes } from "node:crypto";

import * as oidc from "openid-client";
import { join } from "node:path";
import { readFileSync } from "node:fs";

const random = (n = 32) => randomBytes(n).toString("hex");
const hash = (s) => createHash("sha256").update(s).digest("hex");

const day = 86400000;
const roles = ["author", "reviewer", "viewer"];
const requireOk = (v, status = 422) => {
  if (!v) throw Object.assign(Error("Access request refused"), { status });
};
const cookie = (req, name) =>
  req.headers.cookie
    ?.split(/; */)
    .find((v) => v.startsWith(name + "="))
    ?.slice(name.length + 1) || "";
const label = (s) =>
  typeof s === "string" &&
  s.trim().length >= 2 &&
  s.length <= 64 &&
  !/\p{Cc}/u.test(s);

export function identity(root, env = process.env, transport) {
  const origin = env.PIICASSO_ORIGIN || "http://127.0.0.1:5180";
  const secure = origin.startsWith("https://");
  if (
    new URL(origin).origin !== origin ||
    (!secure &&
      !["http://127.0.0.1:5180", "http://127.0.0.1:3000"].includes(origin))
  )
    throw Error("Use an HTTPS origin or local Studio");
  const internal =
    env.PIICASSO_GATEWAY_KEY ||
    readFileSync(join(root, "gateway.key"), "utf8").trim();
  requireOk(/^[a-f0-9]{64}$/i.test(internal));
  const sso = !!(
    env.OIDC_ISSUER &&
    env.OIDC_CLIENT_ID &&
    env.OIDC_CLIENT_SECRET
  );
  if (!sso && (env.OIDC_ISSUER || env.OIDC_CLIENT_ID || env.OIDC_CLIENT_SECRET))
    throw Error("Incomplete OIDC configuration");
  const ssoAppMfa = sso && env.OIDC_APP_MFA === "1";
  const ssoProvider = sso
    ? new URL(env.OIDC_ISSUER).origin === "https://accounts.google.com"
      ? "google"
      : "oidc"
    : undefined;
  const signupDisabled =
    env.PIICASSO_DISABLE_SIGNUP === "1" ||
    (env.NODE_ENV === "production" && env.PIICASSO_DISABLE_SIGNUP !== "0");
  const local = env.PIICASSO_SSO_ONLY !== "1";
  if (!local && !sso) throw Error("SSO-only mode needs provider configuration");
  if (sso && new URL(env.OIDC_ISSUER).protocol !== "https:")
    throw Error("HTTPS issuer required");
  if (env.NODE_ENV === "production" && !secure) throw Error("HTTPS required");
  const { run, get, all, pool, atomic } = database(env);
  const factor = factors({
    run,
    get,
    event: (...args) => event(...args),
    issue,
    view,
    key:
      env.PIICASSO_MFA_KEY ||
      readFileSync(join(root, "mfa.key"), "utf8").trim(),
  });
  const event = async (wid, uid, what, detail = "") =>
    await run(
      "INSERT INTO audit(wid,uid,event,detail,at) VALUES (?,?,?,?,?)",
      wid,
      uid,
      what,
      detail,
      Date.now(),
    );
  const member = async (wid, uid) =>
    await get(
      "SELECT * FROM members WHERE wid=? AND uid=? FOR SHARE",
      wid,
      uid,
    );
  const profile = async (uid) =>
    await get(
      "SELECT id,name,salt IS NULL AS federated,factor IS NOT NULL AS mfa FROM accounts WHERE id=?",
      uid,
    );
  const sid = secure ? "__Host-piicasso" : "piicasso_session";
  const cid = secure ? "__Host-piicasso-mfa" : "piicasso_mfa";
  const formatCookie = (name, value, ttl, site = "Strict") =>
    name +
    "=" +
    value +
    "; HttpOnly; SameSite=" +
    site +
    "; Path=/; Max-Age=" +
    ttl +
    (secure ? "; Secure" : "");
  function setCookie(res, name, value, ttl, site = "Strict") {
    res.setHeader("Set-Cookie", formatCookie(name, value, ttl, site));
  }
  function appendCookie(res, name, value, ttl, site = "Strict") {
    const prev = res.getHeader("Set-Cookie");
    const next = formatCookie(name, value, ttl, site);
    res.setHeader(
      "Set-Cookie",
      prev ? (Array.isArray(prev) ? [...prev, next] : [prev, next]) : next,
    );
  }
  async function issue(req, res, uid) {
    const token = random(),
      now = Date.now();
    await run(
      "DELETE FROM sessions WHERE token=? OR expires<=? OR seen<=?",
      hash(cookie(req, sid)),
      now,
      now - 1800000,
    );
    const wid =
      (
        await get(
          "SELECT wid FROM members WHERE uid=? ORDER BY joined LIMIT 1",
          uid,
        )
      )?.wid ?? null;
    await run(
      "INSERT INTO sessions VALUES (?,?,?,?,?)",
      hash(token),
      uid,
      wid,
      now + day / 3,
      now,
    );
    await event(null, uid, "signed in");
    setCookie(res, sid, token, 28800);
    return { uid, wid, token: hash(token) };
  }
  async function session(req) {
    if (!cookie(req, sid)) return null;
    // Serialize account recovery with session-authorized membership and key changes.
    await get(
      "SELECT id FROM accounts WHERE id=(SELECT uid FROM sessions WHERE token=?) FOR UPDATE",
      hash(cookie(req, sid)),
    );
    const s = await get(
      "SELECT * FROM sessions WHERE token=? AND expires>? AND seen>?",
      hash(cookie(req, sid)),
      Date.now(),
      Date.now() - 1800000,
    );
    if (!s || (!local && !(await profile(s.uid)).federated)) return null;
    if (!req.url.startsWith("/v1/auth/session"))
      await run(
        "UPDATE sessions SET seen=? WHERE token=?",
        Date.now(),
        s.token,
      );
    return s;
  }
  async function view(s) {
    if (!s)
      return {
        user: null,
        workspaces: [],
        active: null,
        sso,
        local,
        registration: local && !signupDisabled,
        ...(ssoProvider ? { ssoProvider } : {}),
      };
    const workspaces = await all(
      "SELECT w.id,w.name,m.role FROM members m JOIN workspaces w ON w.id=m.wid WHERE m.uid=? ORDER BY m.joined",
      s.uid,
    );
    return {
      user: await profile(s.uid),
      workspaces,
      active: workspaces.find((w) => w.id === s.wid) || null,
      sso,
      local,
      ...(ssoProvider ? { ssoProvider } : {}),
    };
  }
  function browser(req) {
    if (req.method !== "GET")
      requireOk(
        req.headers.origin === origin && req.headers["x-piicasso"] === "1",
        403,
      );
    if (req.headers.origin) requireOk(req.headers.origin === origin, 403);
    if (req.headers["sec-fetch-site"])
      requireOk(req.headers["sec-fetch-site"] === "same-origin", 403);
  }
  async function bound(req, s) {
    requireOk(s, 401);
    requireOk(s.wid && req.headers["x-workspace"] === s.wid, 403);
    const m = await member(s.wid, s.uid);
    requireOk(m, 403);
    return m;
  }
  async function authorize(req, path) {
    let m;
    if (req.headers.authorization) {
      const match = /^Bearer (pii_[a-f0-9]{64})$/.exec(
        req.headers.authorization,
      );
      requireOk(match, 401);
      m = await get(
        "SELECT k.wid,k.uid,k.scope,m.role FROM keys k JOIN members m ON m.uid=k.uid AND m.wid=k.wid WHERE k.token=? AND k.expires>?",
        hash(match[1]),
        Date.now(),
      );
      requireOk(m, 401);
      requireOk(local || (await profile(m.uid)).federated, 403);
      requireOk(
        !req.headers["x-workspace"] || req.headers["x-workspace"] === m.wid,
        403,
      );
      if (m.scope === "evaluate") m.role = "evaluation";
      else requireOk(path !== "/v1/policy/evaluate", 403);
    } else {
      requireOk(cookie(req, sid), 401);
      browser(req);
      m = await bound(req, await session(req));
    }
    const { role, uid, wid } = m;
    const allowed =
      req.method === "GET"
        ? role !== "evaluation"
        : path === "/v1/policy/preview"
          ? !req.headers.authorization && ["owner", "author"].includes(role)
          : path === "/v1/policy/evaluate"
            ? ["evaluation", "owner", "author"].includes(role)
            : path === "/v1/changes" || path.endsWith("/withdraw")
              ? ["owner", "author"].includes(role)
              : role === "reviewer";
    if (!allowed) {
      await event(wid, uid, "permission denied", req.method + " " + path);
      return { denied: 403 };
    }
    return {
      authorization: "Bearer " + internal,
      "x-role": role,
      "x-principal": uid,
      "x-workspace": wid,
    };
  }
  const flows = new Map();
  async function federate(req, res, url) {
    requireOk(sso, 404);
    const callback = origin + "/v1/auth/callback";
    const redirect = (location) => {
      res.writeHead(303, {
        Location: location,
        "Referrer-Policy": "no-referrer",
      });
      res.end();
    };
    try {
      for (const [k, v] of flows) if (v.expires < Date.now()) flows.delete(k);
      if (url.pathname === "/v1/auth/sso") {
        requireOk(flows.size < 100, 429);
        const config = await oidc.discovery(
          new URL(env.OIDC_ISSUER),
          env.OIDC_CLIENT_ID,
          env.OIDC_CLIENT_SECRET,
          undefined,
          transport ? { [oidc.customFetch]: transport } : undefined,
        );
        oidc.enableNonRepudiationChecks(config);
        const verifier = oidc.randomPKCECodeVerifier(),
          state = oidc.randomState(),
          nonce = oidc.randomNonce(),
          binding = random();
        const to = oidc.buildAuthorizationUrl(config, {
          scope: "openid profile",
          redirect_uri: callback,
          state,
          nonce,
          code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
          code_challenge_method: "S256",
        });
        flows.set(binding, {
          config,
          verifier,
          state,
          nonce,
          expires: Date.now() + 300000,
        });
        setCookie(res, "pii_flow", binding, 300, "Lax");
        return redirect(to.href);
      }
      const binding = cookie(req, "pii_flow"),
        flow = flows.get(binding);
      flows.delete(binding);
      requireOk(flow && flow.state === url.searchParams.get("state"), 401);
      const result = await oidc.authorizationCodeGrant(
        flow.config,
        new URL(callback + url.search),
        {
          expectedState: flow.state,
          expectedNonce: flow.nonce,
          pkceCodeVerifier: flow.verifier,
          idTokenExpected: true,
        },
      );
      const claims = result.claims();
      requireOk(claims?.sub && claims.iss === env.OIDC_ISSUER, 401);
      requireOk(claims.email_verified !== false, 401);
      const hasMfa =
        (Array.isArray(claims.amr) && claims.amr.includes("mfa")) ||
        (env.OIDC_MFA_ACR && claims.acr === env.OIDC_MFA_ACR);
      requireOk(hasMfa || ssoAppMfa, 401);
      const login = "oidc:" + JSON.stringify([claims.iss, claims.sub]);
      const target = await atomic(async () => {
        await run(
          "INSERT INTO accounts(id,login,name) VALUES (?,?,?) ON CONFLICT DO NOTHING",
          random(16),
          login,
          label(claims.name) ? claims.name : "SSO member",
        );
        const account = await get(
          "SELECT id,name,factor FROM accounts WHERE login=? FOR UPDATE",
          login,
        );
        if (hasMfa) {
          await issue(req, res, account.id);
          appendCookie(res, "pii_flow", "", 0, "Lax");
          return "/console.html";
        }
        const pending = await factor.begin(account, false);
        await event(null, account.id, "SSO verified");
        setCookie(res, cid, pending.challenge, 300, "Lax");
        appendCookie(res, "pii_flow", "", 0, "Lax");
        return "/console.html?sso=mfa";
      });
      redirect(target);
    } catch {
      res.removeHeader("Set-Cookie");
      await event(null, null, "SSO refused");
      redirect("/console.html?sso=failed");
    }
  }
  async function handle(req, res, url, b) {
    const path = url.pathname.slice(9);
    if (req.method === "GET" && ["sso", "callback"].includes(path))
      return federate(req, res, url);
    browser(req);
    const s = [
      "signup",
      "login",
      "recover",
      "replace",
      "verify",
      "sso-challenge",
    ].includes(path)
      ? null
      : await session(req);
    if (req.headers.authorization) requireOk(false, 403);
    if (req.method === "GET" && path === "session") return await view(s);
    if (req.method === "POST") {
      if (path === "sso-challenge") {
        requireOk(ssoAppMfa, 404);
        const pending = await factor.inspect(cookie(req, cid));
        if (!pending) {
          setCookie(res, cid, "", 0, "Lax");
          requireOk(false, 401);
        }
        return pending;
      }
      if (path === "signup" && signupDisabled) requireOk(false, 403);
      if (path === "verify") {
        requireOk(local || ssoAppMfa, 403);
        const result = await factor.verify(req, res, b);
        if (!result.denied && ssoAppMfa) appendCookie(res, cid, "", 0, "Lax");
        return result;
      }
      if (["signup", "login", "recover", "replace"].includes(path)) {
        requireOk(local, 403);
        return factor.login(b, path);
      }
      if (path === "rotate") {
        requireOk(s && (local || ssoAppMfa), 401);
        return factor.rotate(s.uid, b);
      }
      if (path === "audit") {
        requireOk(s, 401);
        requireOk(
          ["personal", "workspace"].includes(b.scope) &&
            (!b.before ||
              (typeof b.before === "string" && /^[0-9]{1,18}$/.test(b.before))),
        );
        const personal = b.scope === "personal";
        if (!personal) requireOk((await bound(req, s)).role === "owner", 403);
        const items = await all(
          "SELECT id,uid,event,detail,at::float8 AS at FROM audit WHERE " +
            (personal ? "wid IS NULL AND uid=?" : "wid=?") +
            " AND id<? ORDER BY id DESC LIMIT 51",
          personal ? s.uid : s.wid,
          b.before || "9223372036854775807",
        );
        return {
          items: items.slice(0, 50),
          next: items.length > 50 ? items[49].id : null,
        };
      }
      if (path === "logout") {
        if (s) await event(null, s.uid, "signed out");
        await run("DELETE FROM sessions WHERE token=?", hash(cookie(req, sid)));
        setCookie(res, sid, "", 0);
        return await view(null);
      }
      requireOk(s, 401);
      if (["create", "join", "switch"].includes(path)) {
        return atomic(async () => {
          let wid = b.workspace;
          if (path === "create") {
            requireOk(label(b.name));
            wid = random(16);
            await run(
              "INSERT INTO workspaces VALUES (?,?)",
              wid,
              b.name.trim(),
            );
            await run(
              "INSERT INTO members(wid,uid,role) VALUES (?,?,?)",
              wid,
              s.uid,
              "owner",
            );
          } else if (path === "join") {
            requireOk(typeof b.code === "string");
            const ticket = await get(
              "SELECT * FROM tickets WHERE token=? AND expires>? FOR UPDATE",
              hash(b.code),
              Date.now(),
            );
            requireOk(ticket, 404);
            wid = ticket.wid;
            requireOk(!(await member(wid, s.uid)), 409);
            await run(
              "INSERT INTO members(wid,uid,role) VALUES (?,?,?)",
              wid,
              s.uid,
              ticket.role,
            );
            await run("DELETE FROM tickets WHERE token=?", ticket.token);
          } else
            requireOk(
              typeof wid === "string" && (await member(wid, s.uid)),
              403,
            );
          await run("UPDATE sessions SET wid=? WHERE token=?", wid, s.token);
          await event(wid, s.uid, path);
          return await view({ ...s, wid });
        });
      }
    }
    const { uid, wid, role } = await bound(req, s);
    if (req.method === "GET" && path === "access") {
      return {
        members: await all(
          "SELECT a.name,m.uid,m.role FROM members m JOIN accounts a ON m.uid=a.id WHERE m.wid=?",
          wid,
        ),
        keys: await all(
          "SELECT id,name,scope,expires::float8 AS expires FROM keys WHERE wid=? AND uid=? AND expires>?",
          wid,
          uid,
          Date.now(),
        ),
        audit:
          role === "owner"
            ? await all(
                "SELECT uid,event,detail,at::float8 AS at FROM audit WHERE wid=? ORDER BY id DESC LIMIT 30",
                wid,
              )
            : [],
      };
    }
    requireOk(req.method === "POST", 405);
    if (path === "key") {
      requireOk(label(b.name) && ["evaluate", "policy"].includes(b.scope));
      requireOk(
        b.scope !== "evaluate" || ["owner", "author"].includes(role),
        403,
      );
      const token = "pii_" + random(),
        id = random(16);
      await run(
        "INSERT INTO keys VALUES (?,?,?,?,?,?,?)",
        hash(token),
        id,
        wid,
        uid,
        b.scope,
        b.name.trim(),
        Date.now() + 30 * day,
      );
      await event(wid, uid, "key issued", id);
      return { token, id };
    }
    if (path === "revoke") {
      requireOk(
        typeof b.id === "string" &&
          (
            await run(
              "DELETE FROM keys WHERE id=? AND wid=? AND uid=?",
              b.id,
              wid,
              uid,
            )
          ).rowCount,
        404,
      );
      await event(wid, uid, "key revoked", b.id);
      return { ok: true };
    }
    requireOk(role === "owner", 403);
    if (path === "invite") {
      requireOk(roles.includes(b.role));
      const code = random(24);
      await run(
        "INSERT INTO tickets VALUES (?,?,?,?)",
        hash(code),
        wid,
        b.role,
        Date.now() + day,
      );
      await event(wid, uid, "invitation issued", b.role);
      return { code };
    }
    if (path === "cancel-invites") {
      await run("DELETE FROM tickets WHERE wid=?", wid);
      await event(wid, uid, "invitations cancelled");
      return { ok: true };
    }
    if (path === "member") {
      requireOk(
        typeof b.uid === "string" && [...roles, "remove"].includes(b.role),
      );
      const target = await member(wid, b.uid);
      requireOk(target && target.role !== "owner", 403);
      return atomic(async () => {
        await run("DELETE FROM keys WHERE uid=? AND wid=?", b.uid, wid);
        if (b.role === "remove")
          await run("DELETE FROM members WHERE uid=? AND wid=?", b.uid, wid);
        else
          await run(
            "UPDATE members SET role=? WHERE uid=? AND wid=?",
            b.role,
            b.uid,
            wid,
          );
        await event(wid, uid, "member " + b.role, b.uid);
        return { ok: true };
      });
    }
    requireOk(false, 404);
  }
  return {
    authorize: (...args) => atomic(() => authorize(...args)),
    handle: (req, res, url, b) =>
      ["/v1/auth/sso", "/v1/auth/callback"].includes(url.pathname)
        ? handle(req, res, url, b)
        : atomic(() => handle(req, res, url, b)),
    ready: () =>
      get("SELECT version FROM migrations WHERE version='0.5'").then((row) =>
        requireOk(row, 503),
      ),
    close: () => pool.end(),
  };
}
