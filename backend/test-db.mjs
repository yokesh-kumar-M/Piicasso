import { randomBytes } from "node:crypto";
import pg from "pg";
import { schema } from "./database.mjs";
export async function testDatabase(t, {empty=false}={}) {
  const url = new URL(process.env.PIICASSO_TEST_DATABASE_URL);
  if (url.hostname !== "127.0.0.1")
    throw Error("Use an isolated loopback test cluster");
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  const name = "test_" + randomBytes(12).toString("hex");
  await admin.query("CREATE DATABASE " + name);
  url.pathname = "/" + name;
  const client = new pg.Client({ connectionString: url.href });
  const close = async () => {
    await client.end();
    try {
      await admin.query("DROP DATABASE " + name + " WITH (FORCE)");
    } finally {
      await admin.end();
    }
  };
  await client.connect();
  if(!empty) await client.query(schema);
  return {
    client,
    close,
    env: {
      PIICASSO_DATABASE_URL: url.href,
      PIICASSO_MFA_KEY: randomBytes(32).toString("hex"),
    },
  };
}
