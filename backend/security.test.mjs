import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { TOTP } from "otpauth";
import { identity } from "./identity.mjs";
import { gateway } from "./gateway.mjs";
import { testDatabase } from "./test-db.mjs";
import { Piicasso } from "../sdk/index.js";

test("backup codes, replay protection, password and device recovery through SDK", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pii-mfa-"));
  await writeFile(join(dir, "gateway.key"), randomBytes(32).toString("hex"));
  const { client, env, close } = await testDatabase(t);
  const auth = identity(dir, env),
    app = gateway({ auth });
  await new Promise((r) => app.listen(0, "127.0.0.1", r));
  t.after(async () => {
    app.close();
    await auth.close();
    await close();
  });
  const baseUrl = "http://127.0.0.1:" + app.address().port;
  let cookie = "";
  const request = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const result = await request(url, {
      ...options,
      headers: { ...options.headers, cookie, origin: "http://127.0.0.1:5180" },
    });
    if (result.headers.has("set-cookie"))
      cookie = result.headers.get("set-cookie").split(";")[0];
    return result;
  });
  const sdk = new Piicasso({ baseUrl, timeoutMs: 12000 });
  const old = randomBytes(20).toString("hex"),
    fresh = randomBytes(20).toString("hex");
  const start = await sdk.signup("member", old);
  const token = (secret, period = 0) =>
    new TOTP({ secret }).generate({ timestamp: Date.now() + 30000 * period });
  const proof = token(start.secret, -1);
  const session = await sdk.verify(start.challenge, proof);
  const oldCodes = session.recoveryCodes;
  assert.equal(oldCodes.length, 8);
  await assert.rejects(sdk.rotateRecoveryCodes(proof), { status: 401 });
  const codes = (await sdk.rotateRecoveryCodes(token(start.secret)))
    .recoveryCodes;
  const { active } = await sdk.createWorkspace("Testing");
  const workspace = new Piicasso({ baseUrl, workspace: active.id });
  await workspace.issueKey("integration", "policy");
  await assert.rejects(sdk.replaceAuthenticator("member", old, oldCodes[0]), {
    status: 401,
  });
  await sdk.recover("member", fresh, codes[0], token(start.secret, 1));
  assert.equal((await sdk.session()).user, null);
  assert.equal(
    (await client.query("SELECT count(*) FROM keys")).rows[0].count,
    "0",
  );
  await assert.rejects(sdk.login("member", old), { status: 401 });
  await assert.rejects(sdk.replaceAuthenticator("member", fresh, codes[0]), {
    status: 401,
  });
  const setup = await sdk.replaceAuthenticator("member", fresh, codes[1]);
  await sdk.verify(setup.challenge, token(setup.secret));
  assert.equal((await sdk.session()).active.id, active.id);
  assert.ok(
    (await sdk.audit()).items.some((e) => e.event === "authenticator replaced"),
  );
  const stored =
    JSON.stringify((await client.query("SELECT * FROM accounts")).rows) +
    JSON.stringify((await client.query("SELECT * FROM audit")).rows);
  for (const secret of [old, fresh, setup.secret, start.secret, ...codes])
    assert(!stored.includes(secret));
  await sdk.logout();
  const blocked = await sdk.login("member", fresh);
  for (let i = 0; i < 5; i++)
    await assert.rejects(sdk.verify(blocked.challenge, "invalid"), {
      status: 401,
    });
  await assert.rejects(sdk.verify(blocked.challenge, token(setup.secret, 1)), {
    status: 429,
  });
});
test("legacy import preserves memberships and tenant policy data exactly once", async (t) => {
  const { client, env, close } = await testDatabase(t);
  t.after(close);
  const root = await mkdtemp(join(tmpdir(), "pii-v04-"));
  const db = new DatabaseSync(join(root, "accounts.sqlite"));
  const wid = "b".repeat(32),
    uid = "a".repeat(32);
  db.exec(`CREATE TABLE accounts(id,login,name,salt,verifier);CREATE TABLE workspaces(id,name);CREATE TABLE members(wid,uid,role);CREATE TABLE audit(wid,uid,event,detail,at);
 INSERT INTO accounts VALUES ('${uid}','oidc:test','Test',NULL,NULL);
 INSERT INTO workspaces VALUES ('${wid}','Example');INSERT INTO members VALUES ('${wid}','${uid}','owner');INSERT INTO audit VALUES ('${wid}','${uid}','create','',123);`);
  db.close();
  await mkdir(join(root, "tenants"));
  const policy = {
    history: [
      {
        version: 1,
        created: 1,
        config: {
          policy: { minimum: 15, organization: false, common: true },
          terms: [],
        },
      },
    ],
    changes: [],
  };
  await writeFile(join(root, "tenants", wid + ".json"), JSON.stringify(policy));
  const run = () =>
    execFileSync(process.execPath, ["backend/import-v04.mjs"], {
      env: { ...process.env, ...env, PIICASSO_DATA: root },
      stdio: "pipe",
      windowsHide: true,
    });
  run();
  assert.throws(run);
  assert.deepEqual(
    (await client.query("SELECT state FROM policies")).rows[0].state,
    policy,
  );
  assert.equal(
    (await client.query("SELECT uid FROM members")).rows[0].uid,
    uid,
  );
  assert.equal((await client.query("SELECT * FROM audit")).rowCount, 2);
});
