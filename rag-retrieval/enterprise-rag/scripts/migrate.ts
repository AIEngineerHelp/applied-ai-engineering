// Applies database migrations (also run automatically when the app or a script opens the database).
import { migrate, openDb } from "../lib/db/client.ts";

const sql = await openDb();
const applied = await migrate(sql);
console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date.");
await sql.close();
