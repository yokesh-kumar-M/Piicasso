// Opt-in Windows development check. All identities are enrolled through the
// gateway in a separate database on the local PostgreSQL installation.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { testDatabase } from "./test-db.mjs";
import { identity } from "./identity.mjs";
import { gateway } from "./gateway.mjs";
import { createServer } from "../chameleon/node_modules/vite/dist/node/index.js";

const secret = (filename) =>
  readFileSync(join(".piicasso", filename), "utf8").trim();
const url = new URL(
  "postgresql://piicasso@127.0.0.1:55436/postgres?sslmode=disable",
);
url.password = secret("pg.pass");
process.env.PIICASSO_TEST_DATABASE_URL = url.href;
const db = await testDatabase();
delete process.env.PIICASSO_TEST_DATABASE_URL;
const root = mkdtempSync(join(process.cwd(), ".piicasso", "studio-check-"));
const origin = "http://127.0.0.1:5180";
const connection = (role) => {
  const uri = new URL(db.env.PIICASSO_DATABASE_URL);
  uri.username = role;
  uri.password = secret(role + ".pass");
  return uri.href;
};
let policy, api, auth, web;
try {
  await db.client.query(readFileSync("backend/grants.sql", "utf8"));
  writeFileSync(join(root, "gateway.key"), randomBytes(32).toString("hex"));
  policy = spawn("backend/target/debug/piicasso.exe", [], {
    windowsHide: true,
    stdio: "inherit",
    env: {
      ...process.env,
      PIICASSO_PORT: "18788",
      PIICASSO_DATA: root,
      PIICASSO_DATABASE_URL: connection("pii_policy"),
    },
  });
  await once(policy, "spawn");
  auth = identity(root, {
    ...db.env,
    PIICASSO_DATABASE_URL: connection("pii_gateway"),
    PIICASSO_ORIGIN: origin,
  });
  api = gateway({ auth, port: 18788 }).listen(18790, "127.0.0.1");
  await once(api, "listening");
  const upstream = "http://127.0.0.1:18790";
  web = await createServer({
    root: "chameleon",
    server: {
      host: "127.0.0.1",
      port: 5180,
      strictPort: true,
      proxy: {
        "/v1/": upstream,
        "/healthz": upstream,
        "/openapi.yaml": upstream,
      },
    },
  });
  await web.listen();
  for (let attempt = 0; attempt < 20; attempt++) {
    if (policy.exitCode !== null) throw Error("Rust service exited");
    if ((await fetch(origin + "/healthz")).ok) break;
    await pause(250);
  }
  if (!(await fetch(origin + "/healthz")).ok)
    throw Error("Isolated stack unavailable");
  const chrome = process.argv.includes("--chrome");
  const browser = process.argv.includes("--browser");
  if (browser) {
    console.log("Browser verification ready at " + origin + "/console.html");
    console.log(
      "Press Enter to print results and remove the isolated database.",
    );
    await new Promise((resolve) => {
      const end = () => {
        clearTimeout(timer);
        process.stdin.off("data", end);
        process.off("SIGINT", end);
        process.stdin.pause();
        resolve();
      };
      const timer = setTimeout(end, 60 * 60 * 1000);
      process.stdin.once("data", end);
      process.once("SIGINT", end);
    });
    console.table(
      (
        await db.client.query(
          "SELECT event,count(*)::int occurrences FROM audit GROUP BY event ORDER BY event",
        )
      ).rows,
    );
    console.table(
      (
        await db.client.query(
          "SELECT role,count(*)::int memberships FROM members GROUP BY role ORDER BY role",
        )
      ).rows,
    );
  } else {
    const run = spawn(
      process.execPath,
      chrome
        ? ["tests/studio.chrome.mjs"]
        : [
            "node_modules/vitest/vitest.mjs",
            "run",
            "tests/authenticated.test.tsx",
            "--maxWorkers=1",
            "--testTimeout=150000",
          ],
      {
        cwd: "chameleon",
        windowsHide: true,
        stdio: "inherit",
        env: { ...process.env, PIICASSO_CHECK_STUDIO: "1" },
      },
    );
    const [exit] = await once(run, "exit");
    if (exit !== 0) throw Error("Authenticated Studio workflow failed");
  }
  const {
    rows: [result],
  } = await db.client.query(`
    SELECT (select count(*)::int from workspaces) workspaces,
           (select count(*)::int from accounts where factor is not null) enrolled,
           (select count(*)::int from members) memberships,
           (select count(*)::int from audit) events,
           (select count(*)::int from keys) remaining_keys,
           (select count(*)::int from sessions) remaining_sessions,
           (select max(jsonb_array_length(state->'history')) from policies) revisions
  `);
  console.log("PostgreSQL verification", result);
  if (
    !browser &&
    (result.enrolled !== 4 ||
      result.memberships !== 5 ||
      result.events < 30 ||
      result.workspaces !== 2 ||
      result.remaining_keys ||
      result.remaining_sessions ||
      result.revisions !== 2)
  )
    throw Error("Unexpected persisted state");
} finally {
  await web?.close();
  api?.close();
  api?.closeAllConnections();
  await auth?.close();
  if (policy?.pid && policy.exitCode === null) {
    const exited = once(policy, "exit");
    policy.kill();
    await exited;
  }
  await db.close();
  rmSync(root, { recursive: true, force: true });
}
