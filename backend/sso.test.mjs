import { createRequire } from "node:module";
import { testDatabase } from "./test-db.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  randomBytes,
  generateKeyPairSync,
  createHash,
  sign,
} from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { identity } from "./identity.mjs";
import { gateway } from "./gateway.mjs";

const { TOTP } = createRequire(import.meta.url)("otpauth");

test("OIDC discovery, PKCE, signed identity, replay prevention and SSO-only sessions", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "piicasso-sso-"));
  await writeFile(join(root, "gateway.key"), randomBytes(32).toString("hex"));
  const issuer = "https://id.example.test";
  const db = await testDatabase(t);
  const env = {
    ...db.env,
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: "piicasso",
    OIDC_CLIENT_SECRET: "fixture",
    PIICASSO_SSO_ONLY: "1",
    PIICASSO_ORIGIN: "https://studio.example.test",
  };
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  let params;
  let amr = ["mfa"];
  async function transport(input, options) {
    const path = new URL(input).pathname;
    if (path === "/.well-known/openid-configuration")
      return Response.json({
        issuer,
        authorization_endpoint: issuer + "/authorize",
        token_endpoint: issuer + "/token",
        jwks_uri: issuer + "/keys",
        id_token_signing_alg_values_supported: ["RS256"],
      });
    if (path === "/keys")
      return Response.json({
        keys: [
          {
            ...publicKey.export({ format: "jwk" }),
            kid: "fixture",
            alg: "RS256",
          },
        ],
      });
    assert.equal(path, "/token");
    assert.equal(
      createHash("sha256")
        .update(new URLSearchParams(options.body).get("code_verifier"))
        .digest("base64url"),
      params.get("code_challenge"),
    );
    const now = Math.floor(Date.now() / 1000);
    const payload =
      encode({ alg: "RS256", kid: "fixture" }) +
      "." +
      encode({
        iss: issuer,
        aud: "piicasso",
        sub: "account-1",
        amr,
        name: "SSO user",
        nonce: params.get("nonce"),
        iat: now,
        exp: now + 300,
      });
    return Response.json({
      token_type: "Bearer",
      access_token: "fixture",
      id_token:
        payload +
        "." +
        sign("RSA-SHA256", Buffer.from(payload), privateKey).toString(
          "base64url",
        ),
    });
  }
  const auth = identity(root, env, transport);
  const api = gateway({ auth });
  await new Promise((resolve) => api.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    api.close();
    await auth.close();
    await db.close();
  });
  const url = "http://127.0.0.1:" + api.address().port + "/v1/auth/";
  const response = await fetch(url + "sso", { redirect: "manual" });
  assert.equal(response.status, 303);
  params = new URL(response.headers.get("location")).searchParams;
  assert.equal(
    params.get("redirect_uri"),
    env.PIICASSO_ORIGIN + "/v1/auth/callback",
  );
  const cb = () =>
    fetch(url + "callback?code=fixture&state=" + params.get("state"), {
      redirect: "manual",
      headers: { cookie: response.headers.get("set-cookie").split(";")[0] },
    });
  const done = await cb();
  assert.equal(done.headers.get("location"), "/console.html");
  const cookie = done.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly.*Secure/);
  const session = await (
    await fetch(url + "session", { headers: { cookie: cookie.split(";")[0] } })
  ).json();
  assert.equal(session.user.name, "SSO user");
  assert.equal(session.active, null);
  assert.equal(session.local, false);
  assert.equal(
    (await cb()).headers.get("location"),
    "/console.html?sso=failed",
  );
  amr = ["pwd"];
  const weak = await fetch(url + "sso", { redirect: "manual" });
  params = new URL(weak.headers.get("location")).searchParams;
  const refused = await fetch(
    url + "callback?code=fixture&state=" + params.get("state"),
    {
      redirect: "manual",
      headers: { cookie: weak.headers.get("set-cookie").split(";")[0] },
    },
  );
  assert.equal(refused.headers.get("location"), "/console.html?sso=failed");
  assert.equal(refused.headers.get("set-cookie"), null);
});

test("Google OIDC with OIDC_APP_MFA enforces Piicasso TOTP enrollment and verification", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "piicasso-google-sso-"));
  await writeFile(join(root, "gateway.key"), randomBytes(32).toString("hex"));
  const issuer = "https://accounts.google.com";
  const db = await testDatabase(t);
  const env = {
    ...db.env,
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: "piicasso-google",
    OIDC_CLIENT_SECRET: "fixture",
    OIDC_APP_MFA: "1",
    PIICASSO_SSO_ONLY: "1",
    PIICASSO_ORIGIN: "https://studio.example.test",
  };
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  let params;
  let emailVerified = true;
  async function transport(input, options) {
    const path = new URL(input).pathname;
    if (path === "/.well-known/openid-configuration")
      return Response.json({
        issuer,
        authorization_endpoint: issuer + "/o/oauth2/v2/auth",
        token_endpoint: issuer + "/token",
        jwks_uri: issuer + "/keys",
        id_token_signing_alg_values_supported: ["RS256"],
      });
    if (path === "/keys")
      return Response.json({
        keys: [
          {
            ...publicKey.export({ format: "jwk" }),
            kid: "google-fixture",
            alg: "RS256",
          },
        ],
      });
    assert.equal(path, "/token");
    assert.equal(
      createHash("sha256")
        .update(new URLSearchParams(options.body).get("code_verifier"))
        .digest("base64url"),
      params.get("code_challenge"),
    );
    const now = Math.floor(Date.now() / 1000);
    const payload =
      encode({ alg: "RS256", kid: "google-fixture" }) +
      "." +
      encode({
        iss: issuer,
        aud: "piicasso-google",
        sub: "google-sub-1",
        email_verified: emailVerified,
        name: "Google Pilot",
        nonce: params.get("nonce"),
        iat: now,
        exp: now + 300,
      });
    return Response.json({
      token_type: "Bearer",
      access_token: "fixture",
      id_token:
        payload +
        "." +
        sign("RSA-SHA256", Buffer.from(payload), privateKey).toString(
          "base64url",
        ),
    });
  }
  const auth = identity(root, env, transport);
  const api = gateway({ auth });
  await new Promise((resolve) => api.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    api.close();
    await auth.close();
    await db.close();
  });
  const url = "http://127.0.0.1:" + api.address().port + "/v1/auth/";
  const initialSession = await (await fetch(url + "session")).json();
  assert.equal(initialSession.sso, true);
  assert.equal(initialSession.ssoProvider, "google");
  assert.equal(initialSession.local, false);

  const startAndCallback = async () => {
    const start = await fetch(url + "sso", { redirect: "manual" });
    assert.equal(start.status, 303);
    params = new URL(start.headers.get("location")).searchParams;
    const flowCookie = start.headers.get("set-cookie").split(";")[0];
    return fetch(url + "callback?code=fixture&state=" + params.get("state"), {
      redirect: "manual",
      headers: { cookie: flowCookie },
    });
  };

  emailVerified = false;
  const unverified = await startAndCallback();
  assert.equal(unverified.headers.get("location"), "/console.html?sso=failed");
  assert.equal(unverified.headers.get("set-cookie"), null);

  emailVerified = true;
  const cb = await startAndCallback();
  assert.equal(cb.headers.get("location"), "/console.html?sso=mfa");
  const cookies = cb.headers.getSetCookie();
  const mfaCookieLine = cookies.find((c) => c.startsWith("__Host-piicasso-mfa="));
  assert.ok(mfaCookieLine, "Expected HttpOnly __Host-piicasso-mfa cookie");
  assert.match(mfaCookieLine, /HttpOnly; SameSite=Lax; Path=\/; Max-Age=300; Secure/);
  assert.ok(!cookies.some((c) => c.startsWith("__Host-piicasso=")));
  const mfaCookie = mfaCookieLine.split(";")[0];

  const browserHeaders = {
    "content-type": "application/json",
    origin: env.PIICASSO_ORIGIN,
    "x-piicasso": "1",
    cookie: mfaCookie,
  };
  assert.equal(
    (
      await fetch(url + "sso-challenge", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: mfaCookie },
        body: "{}",
      })
    ).status,
    403,
  );
  const enroll = await (
    await fetch(url + "sso-challenge", {
      method: "POST",
      headers: browserHeaders,
      body: "{}",
    })
  ).json();
  assert.ok(enroll.challenge && enroll.secret && enroll.qr.startsWith("data:image/png;base64,"));

  const totp = new TOTP({ secret: enroll.secret, digits: 6, period: 30 });
  const nowMs = Date.now();
  const code = totp.generate({ timestamp: nowMs - 30000 });
  const wrong = code === "000000" ? "111111" : "000000";
  assert.equal(
    (
      await fetch(url + "verify", {
        method: "POST",
        headers: browserHeaders,
        body: JSON.stringify({ challenge: enroll.challenge, code: wrong }),
      })
    ).status,
    401,
  );

  const verifiedRes = await fetch(url + "verify", {
    method: "POST",
    headers: browserHeaders,
    body: JSON.stringify({ challenge: enroll.challenge, code }),
  });
  assert.equal(verifiedRes.status, 200);
  const verifiedCookies = verifiedRes.headers.getSetCookie();
  const sessionCookie = verifiedCookies
    .find((c) => c.startsWith("__Host-piicasso="))
    .split(";")[0];
  assert.ok(
    verifiedCookies.some((c) => c.startsWith("__Host-piicasso-mfa=;")),
    "Challenge cookie should be cleared on verify",
  );
  const verified = await verifiedRes.json();
  assert.equal(verified.user.name, "Google Pilot");
  assert.equal(verified.user.federated, true);
  assert.equal(verified.user.mfa, true);
  assert.equal(verified.recoveryCodes.length, 8);

  const second = await startAndCallback();
  assert.equal(second.headers.get("location"), "/console.html?sso=mfa");
  const mfaCookie2 = second.headers
    .getSetCookie()
    .find((c) => c.startsWith("__Host-piicasso-mfa="))
    .split(";")[0];
  const challenge2 = await (
    await fetch(url + "sso-challenge", {
      method: "POST",
      headers: { ...browserHeaders, cookie: mfaCookie2 },
      body: "{}",
    })
  ).json();
  assert.ok(challenge2.challenge && !challenge2.secret && !challenge2.qr);
  assert.equal(
    (
      await fetch(url + "verify", {
        method: "POST",
        headers: { ...browserHeaders, cookie: mfaCookie2 },
        body: JSON.stringify({ challenge: challenge2.challenge, code }),
      })
    ).status,
    401,
  );
  const nextCode = totp.generate({ timestamp: nowMs });
  const login2 = await fetch(url + "verify", {
    method: "POST",
    headers: { ...browserHeaders, cookie: mfaCookie2 },
    body: JSON.stringify({ challenge: challenge2.challenge, code: nextCode }),
  });
  assert.equal(login2.status, 200);
  const session2 = await login2.json();
  assert.equal(session2.user.mfa, true);
  assert.equal(session2.recoveryCodes, undefined);
  assert.ok(sessionCookie);

  const rotated = await fetch(url + "rotate", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: env.PIICASSO_ORIGIN,
      "x-piicasso": "1",
      cookie: login2.headers
        .getSetCookie()
        .find((c) => c.startsWith("__Host-piicasso="))
        .split(";")[0],
    },
    body: JSON.stringify({ code: totp.generate({ timestamp: nowMs + 30000 }) }),
  });
  assert.equal(rotated.status, 200);
  assert.equal((await rotated.json()).recoveryCodes.length, 8);
});
