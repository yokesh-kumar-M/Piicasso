import { runtime } from "./runtime.mjs";
import pg from "pg";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
export function database(env) {
  const url = new URL(env.PIICASSO_DATABASE_URL);
  const remote = url.hostname !== "127.0.0.1";
  if (
    (remote || env.NODE_ENV === "production") &&
    url.search !== "?sslmode=require"
  )
    throw Error("Database TLS required");
  if (!["?sslmode=require", "?sslmode=disable"].includes(url.search))
    throw Error("Specify sslmode explicitly");
  const ssl =
    url.search === "?sslmode=require"
      ? {
          rejectUnauthorized: true,
          ...(env.PIICASSO_DB_CA_FILE
            ? { ca: readFileSync(env.PIICASSO_DB_CA_FILE, "utf8") }
            : {}),
        }
      : false;
  url.search = "";
  const pool = new pg.Pool({
    connectionString: url.href,
    ssl,
    max: 12,
    connectionTimeoutMillis: 4000,
    statement_timeout: 6000,
    idle_in_transaction_session_timeout: 15000,
  });
  pool.on("error", () => console.error("Idle database connection lost"));
  const storage = new AsyncLocalStorage();
  async function atomic(fn) {
    if (storage.getStore()) return fn();
    const c = await pool.connect();
    let out;
    try {
      await c.query("BEGIN");
      out = await storage.run(c, fn);
      await c.query("COMMIT");
    } catch (err) {
      await c.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      c.release();
    }
    if (out?.denied)
      throw Object.assign(Error("Denied"), { status: out.denied });
    return out;
  }
  function query(sql, ...args) {
    let n = 0;
    return (storage.getStore() || pool).query(
      sql.replaceAll("?", () => "$" + ++n),
      args,
    );
  }
  return {
    pool,
    atomic,
    run: query,
    get: async (...a) => (await query(...a)).rows[0],
    all: async (...a) => (await query(...a)).rows,
  };
}
export const schema = readFileSync(
  new URL("./schema.sql", import.meta.url),
  "utf8",
);
if (import.meta.main) {
  const db = database(runtime());
  try {
    await db.atomic(() => db.run(schema));
    console.log("PostgreSQL schema ready");
  } finally {
    await db.pool.end();
  }
}
