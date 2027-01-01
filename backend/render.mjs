// Render exposes one port. Only the gateway listens publicly. Rust stays on loopback.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gateway } from "./gateway.mjs";
import { identity } from "./identity.mjs";

const env = process.env;
const port = Number(env.PORT || 10000);
const rpm = Number(env.PIICASSO_RPM || 240);
if (
  !Number.isInteger(port) ||
  port < 1024 ||
  port > 65535 ||
  port === 8788 ||
  !Number.isSafeInteger(rpm) ||
  rpm < 1
)
  throw Error("Invalid Render port or rate limit");
if (
  env.NODE_ENV !== "production" ||
  !env.PIICASSO_ORIGIN?.startsWith("https://")
)
  throw Error("Set the exact HTTPS frontend origin");
if (!/^[0-9a-f]{64}$/i.test(env.PIICASSO_MFA_KEY || ""))
  throw Error("A persistent 32-byte hex MFA key is required");
function database(name, user) {
  try {
    const url = new URL(env[name]);
    if (
      url.protocol === "postgresql:" &&
      url.username === user &&
      url.password &&
      url.hostname &&
      url.pathname.length > 1 &&
      url.search === "?sslmode=require" &&
      !url.hash
    )
      return url;
  } catch {}
  throw Error("Invalid " + name + " (use " + user + " with ?sslmode=require)");
}
const apiDB = database("PIICASSO_GATEWAY_DATABASE_URL", "pii_gateway");
const policyDB = database("PIICASSO_POLICY_DATABASE_URL", "pii_policy");
if (apiDB.host !== policyDB.host || apiDB.pathname !== policyDB.pathname)
  throw Error("Both roles must use the same database");

// This credential authenticates only the private hop and rotates on each start.
const dir = mkdtempSync(join(tmpdir(), "piicasso-"));
const key = randomBytes(32).toString("hex");
writeFileSync(join(dir, "gateway.key"), key, { mode: 0o600 });
const auth = identity(dir, {
  ...env,
  PIICASSO_DATABASE_URL: apiDB.href,
  PIICASSO_GATEWAY_KEY: key,
});
const policy = spawn("/usr/local/bin/piicasso", [], {
  stdio: ["ignore", "inherit", "inherit"],
  env: {
    NODE_ENV: "production",
    PIICASSO_DATA: dir,
    PIICASSO_PORT: "8788",
    PIICASSO_DATABASE_URL: policyDB.href,
    ...(env.PIICASSO_DB_CA_FILE
      ? { PIICASSO_DB_CA_FILE: env.PIICASSO_DB_CA_FILE }
      : {}),
  },
});
const api = gateway({ auth, limit: rpm });
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  const kill = setTimeout(() => {
    policy.kill("SIGKILL");
    process.exit(1);
  }, 15000);
  kill.unref();
  api.close(async () => {
    policy.kill("SIGINT");
    await auth.close();
  });
}
policy.on("exit", () => {
  if (!stopping) {
    console.error("Policy service exited");
    stop(1);
  }
});
policy.on("error", () => stop(1));
api.on("error", () => stop(1));
process.once("SIGTERM", () => stop(0));
process.once("SIGINT", () => stop(0));
api.listen(port, "0.0.0.0", () =>
  console.log("Gateway listening on port", port),
);
