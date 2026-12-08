// Applies database migrations. Run once per deploy, before starting workers and the console.
import { migrate } from "../lib/db/migrate.ts";
import { closePool, getPool } from "../lib/db/pool.ts";
import { seedDemo } from "../lib/seed.ts";

const db = getPool();
const applied = await migrate(db, (m) => console.log(m));
console.log(applied.length ? `migrated: ${applied.join(", ")}` : "database is up to date");
if (process.argv.includes("--seed")) {
  await seedDemo(db);
  console.log("seeded demo orders");
}
await closePool();
