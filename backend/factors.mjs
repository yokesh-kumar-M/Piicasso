import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { TOTP, Secret } from "otpauth";
import QR from "qrcode";
const random = (n = 32) => randomBytes(n).toString("hex");
const digest = (x) => createHash("sha256").update(x).digest("hex");
const derive = promisify(scrypt);
const check = (v, status = 422) => {
  if (!v) throw Object.assign(Error("Invalid request"), { status });
};
export function factors({ get, run, event, issue, view, key }) {
  check(/^[a-f0-9]{64}$/i.test(key));
  const kek = Buffer.from(key, "hex");
  function seal(uid, value) {
    const nonce = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", kek, nonce);
    cipher.setAAD(Buffer.from(uid));
    return Buffer.concat([
      nonce,
      cipher.update(value),
      cipher.final(),
      cipher.getAuthTag(),
    ]).toString("base64");
  }
  function open(uid, sealed) {
    const data = Buffer.from(sealed, "base64"),
      cipher = createDecipheriv("aes-256-gcm", kek, data.subarray(0, 12));
    cipher.setAAD(Buffer.from(uid));
    cipher.setAuthTag(data.subarray(-16));
    return Buffer.concat([
      cipher.update(data.subarray(12, -16)),
      cipher.final(),
    ]).toString();
  }
  function otp(secret, label) {
    return new TOTP({
      issuer: "PIIcasso",
      label,
      secret,
      digits: 6,
      period: 30,
    });
  }
  function step(account, token, secret = account.factor) {
    if (typeof token !== "string" || !/^\d{6}$/.test(token) || !secret)
      return -1;
    const timestamp = Date.now();
    const delta = otp(open(account.id, secret), account.name).validate({
      token,
      window: 1,
      timestamp,
    });
    return delta === null ? -1 : Math.floor(timestamp / 30000) + delta;
  }
  async function revoke(uid) {
    for (const table of ["sessions", "keys", "challenges"])
      await run("DELETE FROM " + table + " WHERE uid=?", uid);
    await run(
      "DELETE FROM tickets WHERE wid IN (SELECT wid FROM members WHERE uid=? AND role='owner')",
      uid,
    );
    await run(
      "INSERT INTO audit(wid,uid,event,detail,at) SELECT wid,uid,'credentials revoked','account recovery',? FROM members WHERE uid=?",
      Date.now(),
      uid,
    );
  }
  async function denied(uid, action, status = 401) {
    await event(null, uid || null, action);
    return { denied: status };
  }
  async function limit(handle, max) {
    const now = Date.now();
    await run("DELETE FROM throttle WHERE until_ms<=?", now);
    const row = await get(
      "INSERT INTO throttle VALUES (?,1,?) ON CONFLICT(handle) DO UPDATE SET attempts=throttle.attempts+1 RETURNING attempts",
      handle,
      now + 600000,
    );
    return row.attempts <= max;
  }
  let computing = 0;
  async function begin(a, replacement = false) {
    const challenge = random(),
      enroll = replacement || !a.factor;
    const secret = enroll ? new Secret({ size: 20 }).base32 : null;
    await run(
      "DELETE FROM challenges WHERE expires<=? OR uid=?",
      Date.now(),
      a.id,
    );
    await run(
      "INSERT INTO challenges(token,uid,secret,expires,replacement) VALUES (?,?,?,?,?)",
      digest(challenge),
      a.id,
      enroll ? seal(a.id, secret) : null,
      Date.now() + 300000,
      replacement,
    );
    return {
      challenge,
      ...(enroll
        ? {
            secret,
            qr: await QR.toDataURL(otp(secret, a.name).toString(), {
              width: 212,
              margin: 4,
            }),
          }
        : {}),
    };
  }
  async function inspect(raw) {
    if (typeof raw !== "string" || !/^[a-f0-9]{64}$/i.test(raw)) return null;
    const row = await get(
      "SELECT c.uid,c.secret,a.name FROM challenges c JOIN accounts a ON a.id=c.uid WHERE c.token=? AND c.expires>? AND c.tries<5",
      digest(raw),
      Date.now(),
    );
    if (!row) return null;
    if (!row.secret) return { challenge: raw };
    const secret = open(row.uid, row.secret);
    return {
      challenge: raw,
      secret,
      qr: await QR.toDataURL(otp(secret, row.name).toString(), {
        width: 212,
        margin: 4,
      }),
    };
  }
  async function login(b, path) {
    const signup = path === "signup",
      reset = path === "recover";
    check(
      typeof b.username === "string" &&
        /^[a-z0-9_.-]{3,48}$/i.test(b.username) &&
        typeof b.password === "string" &&
        b.password.length <= 512,
    );
    const name = b.username.toLowerCase(),
      login = "local:" + name,
      password = b.password.normalize("NFC");
    if (reset || signup) check([...password].length >= 15);
    const handle = digest((reset ? "reset" : "login") + login);
    if (!(await limit(handle, 8))) return { denied: 429 };
    const a = await get(
      "SELECT * FROM accounts WHERE login=? FOR UPDATE",
      login,
    );
    const salt = reset || !a?.salt ? random(16) : a.salt;
    check(computing < 2, 429);
    computing++;
    let verifier;
    try {
      verifier = await derive(password, salt, 64, {
        N: 131072,
        r: 8,
        p: 1,
        maxmem: 160 * 1024 * 1024,
      });
    } finally {
      computing--;
    }
    try {
      let uid = a?.id;
      if (signup) {
        uid = random(16);
        if (
          !(
            await run(
              "INSERT INTO accounts(id,login,name,salt,verifier) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING",
              uid,
              login,
              name,
              salt,
              verifier.toString("hex"),
            )
          ).rowCount
        )
          return { denied: 409 };
        await event(null, uid, "account registered");
      } else if (reset) {
        const counter = a?.verifier && step(a, b.code);
        if (
          !a ||
          !a.verifier ||
          counter <= Number(a.last_step) ||
          !(await consume(uid, b.recovery))
        )
          return denied(uid, "password reset failed");
        await revoke(uid);
        await run(
          "UPDATE accounts SET salt=?,verifier=?,last_step=? WHERE id=?",
          salt,
          verifier.toString("hex"),
          counter,
          uid,
        );
        await event(null, uid, "password reset");
        return { ok: true };
      } else if (
        !a ||
        !a.salt ||
        !a.verifier ||
        !timingSafeEqual(verifier, Buffer.from(a.verifier, "hex"))
      )
        return denied(uid, "password refused");
      const replacement = path === "replace";
      if (replacement && (!a?.factor || !(await consume(uid, b.recovery))))
        return denied(uid, "device recovery failed");
      if (replacement) {
        await event(null, uid, "device recovery started");
        await revoke(uid);
      }
      return await begin({ id: uid, name, factor: a?.factor }, replacement);
    } finally {
      verifier.fill(0);
    }
  }
  async function consume(uid, code) {
    return (
      typeof code === "string" &&
      /^[a-f0-9]{32}$/.test(code) &&
      (
        await run(
          "DELETE FROM recovery WHERE uid=? AND digest=?",
          uid,
          digest(code),
        )
      ).rowCount === 1
    );
  }
  async function codes(uid) {
    await run("DELETE FROM recovery WHERE uid=?", uid);
    const list = Array.from({ length: 8 }, () => random(16));
    for (const code of list)
      await run("INSERT INTO recovery VALUES (?,?)", uid, digest(code));
    await event(null, uid, "recovery codes issued");
    return list;
  }
  async function verify(req, res, b) {
    check(typeof b.challenge === "string");
    const token = digest(b.challenge);
    const a = await get(
      "SELECT * FROM accounts WHERE id=(SELECT uid FROM challenges WHERE token=?) FOR UPDATE",
      token,
    );
    if (!a) return { denied: 401 };
    const pending = await get(
      "UPDATE challenges SET tries=tries+1 WHERE token=? AND expires>? AND tries<5 RETURNING *",
      token,
      Date.now(),
    );
    if (!pending || !(await limit("otp" + a.id, 10)))
      return denied(a.id, "verification limited", 429);
    const counter = step(a, b.code, pending.secret || a.factor);
    if (counter < 0 || (!pending.secret && counter <= Number(a.last_step)))
      return denied(a.id, "verification failed");
    if (pending.replacement) await revoke(a.id);
    await run(
      "UPDATE accounts SET factor=?,last_step=? WHERE id=?",
      pending.secret || a.factor,
      counter,
      a.id,
    );
    await run("DELETE FROM challenges WHERE uid=?", a.id);
    await run(
      "DELETE FROM throttle WHERE handle IN (?,?)",
      digest("login" + a.login),
      "otp" + a.id,
    );
    let recoveryCodes;
    if (pending.secret) {
      await event(
        null,
        a.id,
        pending.replacement
          ? "authenticator replaced"
          : "authenticator enrolled",
      );
      recoveryCodes = await codes(a.id);
    }
    return { ...(await view(await issue(req, res, a.id))), recoveryCodes };
  }
  async function rotate(uid, b) {
    const a = await get("SELECT * FROM accounts WHERE id=? FOR UPDATE", uid);
    if (!a?.factor) return denied(uid, "code rotation failed", 403);
    if (!(await limit("otp" + uid, 10))) return { denied: 429 };
    const counter = step(a, b.code);
    if (counter <= Number(a.last_step))
      return denied(uid, "code rotation failed");
    await run("UPDATE accounts SET last_step=? WHERE id=?", counter, uid);
    return { recoveryCodes: await codes(uid) };
  }
  return { login, verify, rotate, begin, inspect };
}
