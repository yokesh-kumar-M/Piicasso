import { readFileSync } from "node:fs";
import { createServer } from "node:http";

export function runtime(env = process.env) {
  const cfg = { ...env };
  for (const key of [
    "PIICASSO_DATABASE_URL",
    "PIICASSO_GATEWAY_KEY",
    "PIICASSO_MFA_KEY",
    "OIDC_CLIENT_SECRET",
  ]) {
    const file = cfg[key + "_FILE"];
    if (!file) continue;
    if (cfg[key] !== undefined)
      throw Error("Ambiguous secret configuration for " + key);
    cfg[key] = readFileSync(file, "utf8").trim();
    if (!cfg[key]) throw Error("Empty secret file for " + key);
  }
  return cfg;
}

export function telemetry() {
  const buckets = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, Infinity];
  const counts = buckets.map(() => 0);
  const classes = [0, 0, 0, 0, 0, 0];
  let active = 0,
    total = 0,
    duration = 0,
    denied = 0,
    aborted = 0;
  function observe(res) {
    const start = performance.now();
    active++;
    res.once("close", () => {
      active--;
      if (!res.writableFinished) {
        aborted++;
        return;
      }
      const seconds = (performance.now() - start) / 1000;
      duration += seconds;
      total++;
      classes[Math.floor(res.statusCode / 100)]++;
      if (res.statusCode === 401 || res.statusCode === 403) denied++;
      buckets.forEach((b, i) => {
        if (seconds <= b) counts[i]++;
      });
    });
  }
  function render() {
    return [
      "# TYPE piicasso_gateway_requests_total counter",
      ...[2, 3, 4, 5].map(
        (i) =>
          'piicasso_gateway_requests_total{class="' + i + 'xx"} ' + classes[i],
      ),
      "piicasso_gateway_in_flight " + active,
      "piicasso_gateway_denied_total " + denied,
      "piicasso_gateway_aborted_total " + aborted,
      "# TYPE piicasso_gateway_duration_seconds histogram",
      ...buckets.map(
        (b, i) =>
          'piicasso_gateway_duration_seconds_bucket{le="' +
          (isFinite(b) ? b : "+Inf") +
          '"} ' +
          counts[i],
      ),
      "piicasso_gateway_duration_seconds_count " + total,
      "piicasso_gateway_duration_seconds_sum " + duration,
      "",
    ].join("\n");
  }
  return {
    observe,
    render,
    server: () =>
      createServer((req, res) => {
        if (req.url !== "/metrics" || req.method !== "GET") {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, {
          "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
        });
        res.end(render());
      }),
  };
}
