import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gateway } from "./gateway.mjs";
import { runtime, telemetry } from "./runtime.mjs";
import { database } from "./database.mjs";

test("mounted secrets reject ambiguity, missing content and production plaintext", async () => {
  const dir = await mkdtemp(join(tmpdir(), "studio-runtime-")),
    file = join(dir, "secret");
  await writeFile(file, "fixture\n");
  const env = { PIICASSO_DATABASE_URL_FILE: file };
  assert.equal(runtime(env).PIICASSO_DATABASE_URL, "fixture");
  assert.equal(env.PIICASSO_DATABASE_URL, undefined);
  assert.throws(
    () => runtime({ ...env, PIICASSO_DATABASE_URL: "other" }),
    /Ambiguous/,
  );
  await writeFile(file, " ");
  assert.throws(() => runtime(env), /Empty/);
  assert.throws(
    () =>
      database({
        PIICASSO_DATABASE_URL: "postgres://127.0.0.1/db?sslmode=disable",
        NODE_ENV: "production",
      }),
    /TLS/,
  );
});

test("telemetry has bounded labels and never publishes request values", async (t) => {
  const metrics = telemetry();
  const start = async (s) => {
    await new Promise((resolve) => s.listen(0, "127.0.0.1", resolve));
    t.after(() => s.close());
    return "http://127.0.0.1:" + s.address().port;
  };
  const api = await start(
    gateway({
      metrics,
      auth: {
        handle() {
          throw Object.assign(Error("refused"), { status: 401 });
        },
      },
    }),
  );
  const internal = await start(metrics.server());
  const marker = "private-request-marker";
  assert.equal((await fetch(api + "/metrics")).status, 404);
  assert.equal(
    (
      await fetch(api + "/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-workspace": marker },
        body: JSON.stringify({ password: marker }),
      })
    ).status,
    401,
  );
  const data = await (await fetch(internal + "/metrics")).text();
  assert.match(data, /piicasso_gateway_denied_total 1/);
  assert.match(data, /piicasso_gateway_duration_seconds_count 2/);
  assert(!data.includes(marker));
  assert.equal((await fetch(internal + "/v1/auth/login")).status, 404);
});
