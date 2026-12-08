// Embeddings are bought once. Every vector is stored by (model, sha256 of the exact
// input text), so re-ingesting an unchanged chunk or re-asking a question costs
// nothing. The store can be exported to a compact file (data/embeddings/*.bin) and
// committed, which lets anyone rebuild the index without an API key.
//
// File format: repeated records of [32-byte sha256][768 x float16]. Half precision
// halves the file size; the loss (about 1e-3 per value) does not change rankings
// in a measurable way at this scale.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { EMBED_DIM } from "./config";
import { type Usage, models, sha } from "./gemini";
import { type Sql, vec } from "./db/client";

const RECORD = 32 + EMBED_DIM * 2;

export const embeddingFile = (model: string) => join(/*turbopackIgnore: true*/ process.cwd(), "data", "embeddings", `${model}.bin`);

const parseVec = (s: string): number[] => s.slice(1, -1).split(",").map(Number);

/** Vectors for each text, from the store where possible and from the model otherwise. */
export async function embedAll(sql: Sql, texts: string[]): Promise<{ vectors: number[][]; usage: Usage; fromCache: number }> {
  const m = models();
  const hashes = texts.map(sha);
  const known = new Map<string, number[]>();
  for (let i = 0; i < hashes.length; i += 500) {
    const rows = await sql.query<{ hash: string; embedding: string }>(
      "select hash, embedding::text as embedding from embedding_cache where model = $1 and hash = any($2::text[])",
      [m.embedModel, hashes.slice(i, i + 500)],
    );
    for (const r of rows) known.set(r.hash, parseVec(r.embedding));
  }
  const missing = [...new Set(hashes.filter((h) => !known.has(h)))];
  const missingText = missing.map((h) => texts[hashes.indexOf(h)]);
  let usage: Usage = { model: m.embedModel, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  if (missing.length) {
    const res = await m.embed(missingText);
    usage = res.usage;
    for (let i = 0; i < missing.length; i++) {
      known.set(missing[i], res.vectors[i]);
      await sql.query("insert into embedding_cache (model, hash, embedding) values ($1, $2, $3::vector) on conflict do nothing", [m.embedModel, missing[i], vec(res.vectors[i])]);
    }
  }
  return { vectors: hashes.map((h) => known.get(h)!), usage, fromCache: texts.length - missingText.length };
}

/** Loads a committed embedding file into the store. Returns the number of vectors added. */
export async function importEmbeddings(sql: Sql, model: string, file = embeddingFile(model)): Promise<number> {
  if (!existsSync(file)) return 0;
  const buf = readFileSync(file);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let added = 0;
  const batch: [string, string][] = [];
  const flush = async () => {
    if (!batch.length) return;
    const rows = await sql.query<{ n: number }>(
      `with input as (select unnest($2::text[]) as hash, unnest($3::text[]) as e)
       insert into embedding_cache (model, hash, embedding) select $1, hash, e::vector from input on conflict do nothing returning 1 as n`,
      [model, batch.map((b) => b[0]), batch.map((b) => b[1])],
    );
    added += rows.length;
    batch.length = 0;
  };
  for (let off = 0; off + RECORD <= buf.length; off += RECORD) {
    const hash = buf.subarray(off, off + 32).toString("hex");
    const v = new Array<number>(EMBED_DIM);
    for (let i = 0; i < EMBED_DIM; i++) v[i] = view.getFloat16(off + 32 + i * 2, true);
    batch.push([hash, vec(v)]);
    if (batch.length >= 200) await flush();
  }
  await flush();
  return added;
}

/** Writes every stored vector for a model to its committed file. Returns the record count. */
export async function exportEmbeddings(sql: Sql, model: string, file = embeddingFile(model)): Promise<number> {
  const rows = await sql.query<{ hash: string; embedding: string }>("select hash, embedding::text as embedding from embedding_cache where model = $1 order by hash", [model]);
  const buf = Buffer.alloc(rows.length * RECORD);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  rows.forEach((r, k) => {
    const off = k * RECORD;
    Buffer.from(r.hash, "hex").copy(buf, off);
    parseVec(r.embedding).forEach((x, i) => view.setFloat16(off + 32 + i * 2, x, true));
  });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, buf);
  return rows.length;
}
