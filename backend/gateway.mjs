import { runtime, telemetry } from "./runtime.mjs";
import { identity } from "./identity.mjs";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

const routes = [
  ["GET POST", /^\/v1\/auth\/[a-z-]+$/],
  ["GET", /^\/healthz$/],
  ["POST", /^\/v1\/(simulations|policy\/(evaluate|preview))$/],
  ["GET POST", /^\/v1\/changes$/],
  ["GET", /^\/v1\/policies$/],
  ["POST", /^\/v1\/changes\/[1-9]\d*\/(approve|reject|withdraw)$/],
];
export function gateway({
  auth,
  port = 8788,
  limit = 240,
  metrics = telemetry(),
  timeout = 5000,
} = {}) {
  let windowStart = Date.now(),
    count = 0,
    inFlight = 0;
  return createServer(
    { requestTimeout: 10000, headersTimeout: 5000, maxHeaderSize: 8192 },
    async (req, res) => {
      metrics.observe(res);
      const id = randomUUID();
      res.setHeader("X-Request-Id", id);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      function send(status, data) {
        if (res.destroyed) return;
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(data));
      }
      function fail(status) {
        send(status, { status, requestId: id });
      }
      if (Date.now() - windowStart >= 60000) {
        count = 0;
        windowStart = Date.now();
      }
      if (++count > limit) {
        res.setHeader(
          "Retry-After",
          Math.ceil((windowStart + 60000 - Date.now()) / 1000),
        );
        return fail(429);
      }
      if (
        !req.url.startsWith("/") ||
        req.url.startsWith("//") ||
        req.url.includes("\\") ||
        req.url.includes("#")
      )
        return fail(400);
      const url = new URL(req.url, "http://localhost");
      const { pathname, searchParams } = url;
      if (req.url.split("?")[0] !== pathname) return fail(400);
      if (req.method === "GET" && pathname === "/openapi.yaml") {
        try {
          const spec = await readFile(
            new URL("./openapi.yaml", import.meta.url),
          );
          res.writeHead(200, { "Content-Type": "application/yaml" });
          res.end(spec);
        } catch {
          fail(503);
        }
        return;
      }
      const route = routes.find(([, re]) => re.test(pathname));
      if (!route) return fail(404);
      if (!route[0].split(" ").includes(req.method)) return fail(405);
      if (
        pathname !== "/v1/auth/callback" &&
        [...searchParams].some(
          ([k]) =>
            pathname !== "/v1/changes" ||
            req.method !== "GET" ||
            !["before", "status"].includes(k),
        )
      )
        return fail(400);
      if (inFlight >= 32) return fail(503);
      const headers = { Accept: "application/json", "X-Request-Id": id };

      if (
        req.method === "POST" &&
        req.headers["content-type"]?.split(";")[0] !== "application/json"
      )
        return fail(415);
      if (Number(req.headers["content-length"]) > 32768) return fail(413);
      inFlight++;
      try {
        let body;
        if (req.method === "POST") {
          const chunks = [];
          let bytes = 0;
          for await (const chunk of req) {
            bytes += chunk.length;
            if (bytes > 32768) return fail(413);
            chunks.push(chunk);
          }
          headers["Content-Type"] = "application/json";
          body = Buffer.concat(chunks);
        }
        if (pathname.startsWith("/v1/auth/")) {
          let data = {};
          if (body) {
            try {
              data = JSON.parse(body.toString("utf8"));
            } catch {
              return fail(400);
            }
          }
          if (!data || typeof data !== "object" || Array.isArray(data))
            return fail(400);
          const result = await auth.handle(req, res, url, data);
          if (!res.writableEnded) send(200, result);
          return;
        }
        if (!["/healthz", "/v1/simulations"].includes(pathname))
          Object.assign(headers, await auth.authorize(req, pathname));
        if (pathname === "/healthz" && auth?.ready) await auth.ready();
        const upstream = await fetch(
          "http://127.0.0.1:" + port + pathname + url.search,
          {
            method: req.method,
            body,
            headers,
            redirect: "error",
            signal: AbortSignal.timeout(timeout),
          },
        );
        if (!upstream.ok) {
          await upstream.body?.cancel();
          return fail(upstream.status);
        }
        const json = await upstream.json();
        if (pathname === "/healthz") {
          if (json.version !== "0.5.0") return fail(503);
          json.gateway = "0.5.0";
        }
        send(upstream.status, json);
      } catch (e) {
        if (res.headersSent) return;
        res.removeHeader("Set-Cookie");
        fail(e.status || (e.name === "TimeoutError" ? 504 : 502));
      } finally {
        inFlight--;
      }
    },
  );
}
if (import.meta.main) {
  const env = runtime();
  const auth = identity(
    env.PIICASSO_DATA ||
      fileURLToPath(new URL("../.piicasso/", import.meta.url)),
    env,
  );
  const limit = Number(env.PIICASSO_RPM || 240);
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw Error("Invalid rate limit");
  const metrics = telemetry();
  const monitor = env.PIICASSO_METRICS_HOST
    ? metrics.server().listen(9091, env.PIICASSO_METRICS_HOST)
    : null;
  const api = gateway({ auth, metrics, limit }).listen(8790, "127.0.0.1", () =>
    console.log("Piicasso gateway ready"),
  );
  const stop = () => {
    monitor?.close();
    api.close(() => auth.close());
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
