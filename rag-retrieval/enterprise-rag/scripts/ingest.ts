// Indexes the corpus into the database.
//
//   npm run ingest              sync corpus/manifest.json (new and changed documents only)
//   npm run ingest -- --updates also apply corpus/updates/updates.json (the "document updated" demo)
//   npm run ingest -- --reset   remove the update documents again and restore the originals
//
// Stored vectors in data/embeddings/ are loaded first, so the committed corpus indexes
// with no API calls. Anything new is embedded with Gemini (needs GEMINI_API_KEY) and
// the file is rewritten so the new vectors can be committed too.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "../lib/config.ts";
import { openDb } from "../lib/db/client.ts";
import { exportEmbeddings, importEmbeddings } from "../lib/embeddings.ts";
import { type DocEntry, loadManifest, syncCorpus } from "../lib/ingest/pipeline.ts";

const args = new Set(process.argv.slice(2));
const sql = await openDb();
const model = config().EMBED_MODEL;
const imported = await importEmbeddings(sql, model);
if (imported) console.log(`Loaded ${imported} stored vectors for ${model}`);

const base = loadManifest();
let entries: DocEntry[] = base;
const updatesFile = join(process.cwd(), "corpus", "updates", "updates.json");
if (args.has("--updates") && existsSync(updatesFile)) {
  entries = [...base, ...(JSON.parse(readFileSync(updatesFile, "utf8")) as DocEntry[])];
} else if (args.has("--reset")) {
  // Restoring originals: their rows are marked current again, then the sync below removes the updates.
  await sql.query("update documents set status = 'current' where id = any($1::text[])", [base.map((e) => e.id).filter((id) => !base.some((e) => e.supersedes === id))]);
  await sql.query("update chunks c set status = d.status from documents d where d.id = c.document_id");
}

const report = await syncCorpus(sql, entries, {
  prune: true,
  onProgress: (r) => console.log(`${r.status.padEnd(9)} ${r.id.padEnd(36)} ${String(r.chunks).padStart(3)} chunks${r.embedded ? `, ${r.embedded} embedded` : ""}${r.error ? `  ERROR ${r.error}` : ""}`),
});
const failed = report.results.filter((r) => r.status === "failed");
console.log(
  `\n${report.results.length} documents in ${(report.ms / 1000).toFixed(1)} s; superseded: ${report.superseded.length}; removed: ${report.removed.length}; ` +
    `cached answers invalidated: ${report.invalidatedAnswers}; embedding cost: $${report.costUsd.toFixed(4)}`,
);
const stats = await sql.query<{ chunks: number; current: number }>("select count(*)::int as chunks, count(*) filter (where status = 'current')::int as current from chunks");
console.log(`Index: ${stats[0].chunks} chunks (${stats[0].current} current)`);
if (report.results.some((r) => r.embedded > 0) && !model.startsWith("fake")) console.log(`Wrote ${await exportEmbeddings(sql, model)} vectors to data/embeddings/${model}.bin`);
await sql.close();
if (failed.length) process.exit(1);
