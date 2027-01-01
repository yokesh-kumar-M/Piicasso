import { DatabaseSync } from "node:sqlite";
import { database } from "./database.mjs";
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
const root = process.env.PIICASSO_DATA || ".piicasso";
const legacy = new DatabaseSync(join(root, "accounts.sqlite"), {
  readOnly: true,
});
const db = database(process.env);
try {
  await db.atomic(async () => {
    await db.run(
      "LOCK TABLE accounts,workspaces,policies IN ACCESS EXCLUSIVE MODE",
    );
    if (
      (
        await db.get(
          "SELECT EXISTS(SELECT 1 FROM accounts UNION ALL SELECT 1 FROM workspaces UNION ALL SELECT 1 FROM migrations WHERE version='import04') AS used",
        )
      ).used
    )
      throw Error("Import requires an empty destination");
    for (const [table, columns] of Object.entries({
      accounts: "id,login,name,salt,verifier",
      workspaces: "id,name",
      members: "wid,uid,role",
      audit: "wid,uid,event,detail,at",
    })) {
      for (const row of legacy
        .prepare("SELECT " + columns + " FROM " + table + " ORDER BY rowid")
        .iterate()) {
        const args = Object.values(row);
        await db.run(
          "INSERT INTO " +
            table +
            "(" +
            columns +
            ") VALUES (" +
            args.map(() => "?").join(",") +
            ")",
          ...args,
        );
        if (table === "workspaces") {
          if (!/^[0-9a-f]{32}$/.test(row.id)) throw Error("Invalid workspace");
          const path = join(root, "tenants", row.id + ".json");
          if (existsSync(path)) {
            const state = JSON.parse(readFileSync(path, "utf8"));
            if (!state.history?.length || !Array.isArray(state.changes))
              throw Error("Invalid policy history");
            await db.run(
              "INSERT INTO policies(wid,state) VALUES (?,?)",
              row.id,
              state,
            );
          }
          await db.run(
            "INSERT INTO audit(wid,uid,event,detail,at) VALUES (?,'system','workspace migrated','0.4',?)",
            row.id,
            Date.now(),
          );
        }
      }
    }
    await db.run("INSERT INTO migrations VALUES ('import04')");
  });
  console.log("Import committed. Sessions, invitations and API keys retired.");
} finally {
  legacy.close();
  await db.pool.end();
}
