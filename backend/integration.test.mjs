import { testDatabase } from "./test-db.mjs";
import { TOTP } from "otpauth";
import { identity } from "./identity.mjs";
import { gateway } from "./gateway.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

test(
  "installed SDK, isolated Rust API, restart and restoration",
  { timeout: 180000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "piicasso-contract-"));
    const archive = resolve("sdk/piicasso-sdk-0.5.0.tgz");
    const cli =
      process.env.npm_execpath ||
      [
        join(process.execPath, "..", "node_modules/npm/bin/npm-cli.js"),
        join(process.execPath, "..", "..", "lib/node_modules/npm/bin/npm-cli.js"),
      ].find((p) => existsSync(p));
    assert.ok(cli, "Unable to locate npm-cli.js");
    await writeFile(join(dir, "package.json"), '{"private":true}');
    execFileSync(
      process.execPath,
      [
        cli,
        "install",
        "--offline",
        "--no-audit",
        "--no-fund",
        "--ignore-scripts",
        archive,
      ],
      { cwd: dir, windowsHide: true },
    );
    const { Piicasso } = await import(
      pathToFileURL(join(dir, "node_modules/@piicasso/sdk/index.js"))
    );
    const key = async (role) => {
      const s = randomBytes(32).toString("hex");
      await writeFile(join(dir, role + ".key"), s);
      return s;
    };
    await key("gateway");
    const { client, env, close } = await testDatabase(t);
    const auth = identity(dir, env);
    const api = gateway({ port: 18788, auth });
    t.after(async () => {
      await auth.close();
      await close();
    });
    await new Promise((resolve) => api.listen(0, "127.0.0.1", resolve));
    t.after(() => api.close());
    const baseUrl = "http://127.0.0.1:" + api.address().port;
    function browser() {
      let cookie = "",
        wid = "";
      async function call(path, body, status = 200, extra = {}) {
        const res = await fetch(baseUrl + "/v1/auth/" + path, {
          method: body ? "POST" : "GET",
          headers: {
            origin: "http://127.0.0.1:5180",
            "x-piicasso": "1",
            "x-workspace": wid,
            cookie,
            "content-type": "application/json",
            ...extra,
          },
          body: body && JSON.stringify(body),
        });
        assert.equal(res.status, status, path);
        const c = res.headers.get("set-cookie");
        if (c) cookie = c.split(";")[0];
        const data = await res.json();
        if (data.active) wid = data.active.id;
        return data;
      }
      return call;
    }
    const a = browser(),
      b = browser(),
      c = browser();
    const login = (username) => ({
      username,
      password: randomBytes(24).toString("hex"),
    });
    const account = login("alice");
    const otp = (secret, delta = 0) =>
      new TOTP({ secret }).generate({ timestamp: Date.now() + delta * 30000 });
    const enroll = async (call, credentials) => {
      const setup = await call("signup", credentials);
      assert.equal((await call("session")).user, null);
      assert.ok(setup.qr.startsWith("data:image/png"));
      const proof = { challenge: setup.challenge, code: otp(setup.secret, -1) };
      const session = await call("verify", proof);
      assert.equal(session.recoveryCodes.length, 8);
      await call("verify", proof, 401);
      return { ...session, secret: setup.secret };
    };
    const alice = await enroll(a, account);
    await a("logout", {});
    assert.equal((await a("session")).user, null);
    const { challenge } = await a("login", account);
    await a("verify", { challenge, code: "invalid" }, 401);
    await a("verify", { challenge, code: otp(alice.secret) });
    const wa = (await a("create", { name: "North" })).active.id;
    const bob = (await enroll(b, login("bob"))).user;
    const wc = (await enroll(c, login("cathy")),
    await c("create", { name: "South" })).active.id;
    await c("switch", { workspace: wa }, 403);
    await c("access", undefined, 403, { "x-workspace": wa });
    await a("invite", { role: "reviewer" }, 403, {
      origin: "https://wrong.invalid",
    });
    const { code } = await a("invite", { role: "reviewer" });
    await b("join", { code });
    await c("join", { code }, 404);
    await b("invite", { role: "author" }, 403);
    async function issue(call, scope = "policy") {
      return await call("key", { scope, name: "Test key" });
    }
    const reviewerKey = await issue(b);
    const reviewer = new Piicasso({ baseUrl, apiKey: reviewerKey.token });
    const ownerKey = await issue(a);
    const admin = new Piicasso({ baseUrl, apiKey: ownerKey.token });
    const reader = new Piicasso({
      baseUrl,
      apiKey: (await issue(a, "evaluate")).token,
    });
    const other = new Piicasso({ baseUrl, apiKey: (await issue(c)).token });
    const list = join(dir, "custom.txt");
    const marker = "test-only-" + randomBytes(12).toString("hex");
    await writeFile(list, "a custom list example");
    let logs = "",
      child;
    async function start() {
      child = spawn(
        resolve(
          "backend/target/debug/piicasso" +
            (process.platform === "win32" ? ".exe" : ""),
        ),
        [],
        {
          windowsHide: true,
          env: {
            ...process.env,
            ...env,
            PIICASSO_DATA: dir,
            PIICASSO_PORT: "18788",
            PIICASSO_BLOCKLIST: list,
          },
        },
      );
      child.stdout.on("data", (d) => (logs += d));
      child.stderr.on("data", (d) => (logs += d));
      for (let i = 0; i < 350; i++) {
        if (child.exitCode !== null) throw Error("Startup failed: " + logs);
        if (logs.includes("http://127.0.0.1:18788")) return;
        await delay(200);
      }
      throw Error("Startup timed out");
    }
    async function stop() {
      if (child && child.exitCode === null && child.signalCode === null) {
        const done = once(child, "exit");
        child.kill();
        await done;
      }
    }
    t.after(stop);
    await start();
    await assert.rejects(reader.policies(), { status: 403 });
    await assert.rejects(new Piicasso({ baseUrl }).evaluate(marker), {
      status: 401,
    });
    assert.equal(
      (await reader.simulate({ minimum: 15, organization: true, common: true }))
        .results.length,
      12,
    );
    const initial = await admin.policies();
    assert.equal(initial.source, "custom");
    assert.equal(
      (await reader.evaluate("a custom list example")).code,
      "BLOCKLIST",
    );
    const changes = {
      policy: { minimum: 18, organization: true, common: true },
      terms: ["Example Org"],
    };
    const first = await admin.propose(
      1,
      changes,
      "Increase minimum and review context",
    );
    const second = await admin.propose(
      1,
      { ...changes, terms: ["Other"] },
      "Alternative scope",
    );
    assert.equal((await reader.evaluate(marker)).version, 1);
    await assert.rejects(admin.approve(first.id, "Self review"), {
      status: 403,
    });
    await assert.rejects(reader.changes(), { status: 403 });
    await assert.rejects(reviewer.withdraw(first.id, "Withdraw request"), {
      status: 403,
    });
    assert.equal((await reviewer.changes({ status: "pending" })).pending, 2);
    const outcomes = await Promise.allSettled([
      reviewer.approve(first.id, "Reviewed settings"),
      reviewer.approve(first.id, "Second review"),
    ]);
    assert.equal(outcomes.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(
      outcomes.find((r) => r.status === "rejected").reason.status,
      409,
    );
    await assert.rejects(reviewer.approve(second.id, "Late approval"), {
      status: 409,
    });
    assert.equal(
      (await reviewer.changes({ status: "superseded" })).items[0].id,
      second.id,
    );
    await assert.rejects(
      admin.propose(1, initial.revisions[0].config, "Stale proposal"),
      { status: 409 },
    );
    assert.equal(
      (await reader.evaluate("An example org phrase")).decision,
      "Review",
    );
    assert.equal((await reader.evaluate(marker)).version, 2);
    await stop();
    assert(!logs.includes(marker));
    assert(
      !JSON.stringify(
        (await client.query("select state from policies")).rows,
      ).includes(marker),
    );
    const audit = await a("audit", { scope: "workspace" });
    assert.equal(
      audit.items.filter((e) => e.event === "policy approved").length,
      1,
    );
    await b("audit", { scope: "workspace" }, 403);
    assert(
      !(await c("audit", { scope: "workspace" })).items.some(
        (e) => e.event === "policy approved",
      ),
    );
    await assert.rejects(client.query("DELETE FROM audit"), /Append-only/);
    logs = "";
    await start();
    assert.equal((await admin.policies()).revisions[0].version, 2);
    assert.equal(
      (await admin.changes({ status: "approved" })).items[0].resolution.version,
      2,
    );
    const restore = () =>
      admin.propose(2, initial.revisions[0].config, "Restore original");
    const rejected = await restore();
    await reviewer.reject(rejected.id, "Needs review");
    await assert.rejects(reviewer.approve(rejected.id, "Late review"), {
      status: 409,
    });
    const withdrawn = await restore();
    await admin.withdraw(withdrawn.id, "Obsolete request");
    await assert.rejects(reviewer.approve(withdrawn.id, "Late review"), {
      status: 409,
    });
    const rollback = await restore();
    assert.equal(
      (await reviewer.approve(rollback.id, "Restore approved")).resolution
        .version,
      3,
    );
    assert.equal((await admin.changes()).pending, 0);
    assert.equal(
      (await reader.evaluate("An example org phrase")).decision,
      "Allow",
    );
    assert.equal((await other.policies()).revisions[0].version, 1);
    assert.deepEqual((await other.changes()).items, []);
    await assert.rejects(
      new Piicasso({
        baseUrl,
        apiKey: ownerKey.token,
        workspace: wc,
      }).policies(),
      { status: 403 },
    );
    await a("member", { uid: bob.id, role: "viewer" });
    await assert.rejects(reviewer.policies(), { status: 401 });
    const viewer = new Piicasso({ baseUrl, apiKey: (await issue(b)).token });
    assert.equal((await viewer.policies()).revisions[0].version, 3);
    await assert.rejects(viewer.propose(3, changes, "No access"), {
      status: 403,
    });
    await a("member", { uid: bob.id, role: "remove" });
    await b("access", undefined, 403);
    await assert.rejects(viewer.policies(), { status: 401 });
    const temp = await issue(a);
    await a("revoke", { id: temp.id });
    const recovery = alice.recoveryCodes[0];
    const reset = { ...login("alice"), recovery, code: otp(alice.secret, 1) };
    await a("recover", { ...reset, code: "invalid" }, 401);
    await a("recover", reset);
    assert.equal((await a("session")).user, null);
    await a("login", account, 401);
    await a("replace", { ...reset, recovery }, 401);
    const replacement = await a("replace", {
      ...reset,
      recovery: alice.recoveryCodes[1],
    });
    await a("verify", {
      challenge: replacement.challenge,
      code: otp(replacement.secret),
    });
    assert(
      (await a("audit", { scope: "personal" })).items.some(
        (e) => e.event === "password reset",
      ),
    );
    const log = JSON.stringify(
      (await client.query("SELECT * FROM audit")).rows,
    );
    for (const sensitive of [
      recovery,
      alice.secret,
      account.password,
      marker,
      ownerKey.token,
    ])
      assert(!log.includes(sensitive));
    await assert.rejects(admin.policies(), { status: 401 });
  },
);
