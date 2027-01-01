import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { gateway } from "./gateway.mjs";
test("allowlist, credentials, request IDs, limits and upstream outage", async (t) => {
  const listen = async (server) => {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    return server.address().port;
  };
  const app = createServer((req, res) => {
    assert.equal(req.headers.authorization, "Bearer test");
    assert.equal(req.headers.cookie, undefined);
    res.end(JSON.stringify({ ok: true }));
  });
  const port = await listen(app);
  const base =
    "http://127.0.0.1:" +
    (await listen(
      gateway({
        auth: { authorize: () => ({ authorization: "Bearer test" }) },
        port,
        limit: 6,
      }),
    ));
  const get = (path, options) => fetch(base + path, options);
  const r = await get("/v1/changes?status=pending", {
    headers: { authorization: "Bearer test", cookie: "test=1" },
  });
  assert.ok(r.headers.get("x-request-id"));
  assert.ok((await r.json()).ok);
  assert.equal((await get("/v1/policies", { method: "POST" })).status, 405);
  assert.equal((await get("/v1/private")).status, 404);
  assert.equal((await get("/v1/policies?password=no")).status, 400);
  assert.equal(
    (
      await get("/v1/changes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "x".repeat(33000),
      })
    ).status,
    413,
  );
  await new Promise((resolve) => app.close(resolve));
  assert.equal((await get("/healthz")).status, 502);
  assert.equal((await get("/healthz")).status, 429);
});
