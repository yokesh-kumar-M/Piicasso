// Bootstrap only the dedicated Windows development cluster.
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import pg from "pg";
import { schema } from "./database.mjs";
const password = readFileSync(".piicasso/pg.pass", "utf8").trim();
const opts = { host: "127.0.0.1", port: 55436, user: "piicasso", password };
const admin = new pg.Client({ ...opts, database: "postgres" });
await admin.connect();
try {
  if (
    !(await admin.query("SELECT 1 FROM pg_database WHERE datname='studio'"))
      .rowCount
  )
    await admin.query("CREATE DATABASE studio");
  for (const role of ["pii_gateway", "pii_policy"]) {
    const file = ".piicasso/" + role + ".pass";
    if (
      !(await admin.query("SELECT 1 FROM pg_roles WHERE rolname=$1", [role]))
        .rowCount
    ) {
      if (!existsSync(file))
        writeFileSync(file, randomBytes(32).toString("hex"), {
          flag: "wx",
          mode: 0o600,
        });
      const value = readFileSync(file, "utf8").trim();
      if (!/^[a-f0-9]{64}$/.test(value)) throw Error("Invalid credential");
      await admin.query(
        "CREATE ROLE " + role + " LOGIN PASSWORD '" + value + "'",
      );
    }
  }
} finally {
  await admin.end();
}
const db = new pg.Client({ ...opts, database: "studio" });
await db.connect();
try {
  await db.query("BEGIN");
  await db.query(schema);
  await db.query(
    readFileSync(new URL("./grants.sql", import.meta.url), "utf8"),
  );
  await db.query("COMMIT");
  console.log("Local service roles and schema ready");
} finally {
  await db.end();
}
