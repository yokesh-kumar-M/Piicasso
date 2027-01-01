import { test } from "node:test";
import assert from "node:assert/strict";
import { createApi } from "./server.mjs";
import { Piicasso, PiicassoError } from "../sdk/index.js";
test("SDK and HTTP contract", async (t) => {
  const api = createApi();
  await new Promise((resolve) => api.listen(0, "127.0.0.1", resolve));
  t.after(() => api.close());
  const baseUrl = "http://127.0.0.1:" + api.address().port;
  const sdk = new Piicasso({ baseUrl });
  const policy = { minimum: 15, organization: true, common: true };
  const report = await sdk.simulate(policy);
  assert.equal(report.results.length, 12);
  assert.equal(report.results.filter((r) => r.decision === "Review").length, 3);
  assert.equal(report.results.filter((r) => r.decision === "Block").length, 4);
  assert.equal(
    (
      await sdk.simulate({
        ...policy,
        minimum: 8,
        common: false,
        organization: false,
      })
    ).results.every((r) => r.decision === "Allow"),
    true,
  );
  await assert.rejects(sdk.simulate({ ...policy, minimum: 33 }), PiicassoError);
  for (const [body, status] of [
    ["{", 400],
    [JSON.stringify({ ...policy, extra: true }), 422],
    ["x".repeat(1025), 413],
  ]) {
    const res = await fetch(baseUrl + "/v1/simulations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    assert.equal(res.status, status);
  }
});
