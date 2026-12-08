// The indexing pipeline: file -> parse -> chunk -> embed -> index, run per document.
//
// It is incremental. A document's content hash covers its bytes and its metadata;
// an unchanged document is skipped without parsing or embedding, and a changed one
// has its chunks replaced in one transaction, so a search never sees half a document.
// A new version that `supersedes` an older one marks the old version (and its chunks)
// superseded, and invalidates every cached answer that cited it.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Sql, vec } from "../db/client";
import { embedAll } from "../embeddings";
import { formatDocument, sha } from "../gemini";
import { invalidateForDocuments } from "../cache/semantic";
import { chunkBlocks, contextualText, type Chunk } from "./chunk";
import { parseFile } from "./parse";

export interface DocEntry {
  id: string;
  file: string;
  title: string;
  type: string;
  format: "pdf" | "docx" | "md" | "html" | "csv";
  department?: string;
  access: string[];
  effectiveDate?: string;
  version?: number | string;
  supersedes?: string;
  policyNumber?: string;
  summary?: string;
}

export interface IngestResult {
  id: string;
  status: "added" | "updated" | "unchanged" | "failed";
  chunks: number;
  embedded: number;
  reusedVectors: number;
  parseMs: number;
  costUsd: number;
  error?: string;
  invalidatedAnswers?: number;
}

export const CORPUS = () => process.env.CORPUS_DIR ?? join(/*turbopackIgnore: true*/ process.cwd(), "corpus");
/** Where the served (rendered) file for a document lives. */
export const servedFile = (e: Pick<DocEntry, "id" | "format">) => join(/*turbopackIgnore: true*/ CORPUS(), "files", `${e.id}.${e.format}`);
/** The family of a document: its id without a trailing version or year, shared by all its versions. */
export const familyOf = (e: DocEntry, all: Map<string, DocEntry>): string => {
  let cur = e;
  const seen = new Set<string>();
  while (cur.supersedes && all.has(cur.supersedes) && !seen.has(cur.supersedes)) {
    seen.add(cur.supersedes);
    cur = all.get(cur.supersedes)!;
  }
  return cur.id;
};

export async function ingestDocument(sql: Sql, e: DocEntry, family: string): Promise<IngestResult> {
  const data = readFileSync(servedFile(e));
  const hash = sha(`${sha(data.toString("base64"))}:${JSON.stringify({ ...e, file: undefined })}`);
  const existing = await sql.query<{ content_hash: string }>("select content_hash from documents where id = $1", [e.id]);
  if (existing[0]?.content_hash === hash) return { id: e.id, status: "unchanged", chunks: 0, embedded: 0, reusedVectors: 0, parseMs: 0, costUsd: 0 };

  const t0 = performance.now();
  const parsed = await parseFile(e.format, data, e.title);
  const chunks: Chunk[] = chunkBlocks(parsed.blocks, { title: e.title, type: e.type });
  const parseMs = Math.round(performance.now() - t0);
  if (!chunks.length) throw new Error(`No text extracted from ${e.id}`);

  const texts = chunks.map((c) => contextualText(e.title, { type: e.type, effectiveDate: e.effectiveDate, version: e.version }, c));
  const { vectors, usage, fromCache } = await embedAll(sql, texts.map((t) => formatDocument(e.title, t)));

  const superseded = await sql.query<{ status: string }>("select status from documents where id = $1", [e.id]);
  const status = superseded[0]?.status === "superseded" ? "superseded" : "current";
  await sql.tx(async (q) => {
    await q.query("delete from chunks where document_id = $1", [e.id]);
    await q.query(
      `insert into documents (id, family, version, title, type, format, department, access, effective_date, policy_number, summary, supersedes, source_path, content_hash, status, pages, chunk_count, parse_ms, ingested_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18, now())
       on conflict (id) do update set family=$2, version=$3, title=$4, type=$5, format=$6, department=$7, access=$8, effective_date=$9, policy_number=$10,
         summary=$11, supersedes=$12, source_path=$13, content_hash=$14, pages=$16, chunk_count=$17, parse_ms=$18, ingested_at=now()`,
      [e.id, family, String(e.version ?? 1), e.title, e.type, e.format, e.department ?? null, e.access, e.effectiveDate ?? null, e.policyNumber ?? null, e.summary ?? null, e.supersedes ?? null, e.file, hash, status, parsed.pages ?? null, chunks.length, parseMs],
    );
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      await q.query(
        `insert into chunks (id, document_id, ord, kind, section, page, text, embed_text, tokens, content_hash, access, status, doc_type, department, effective_date, embedding, len)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::vector, 0)`,
        [`${e.id}#${c.ord}`, e.id, c.ord, c.kind, c.section, c.page ?? null, c.text, texts[i], c.tokens, sha(texts[i]), e.access, status, e.type, e.department ?? null, e.effectiveDate ?? null, vec(vectors[i])],
      );
    }
    // Document length for BM25: the number of word positions in the chunk's text-search vector.
    await q.query("update chunks set len = coalesce((select sum(coalesce(array_length(positions, 1), 1)) from unnest(tsv)), 0) where document_id = $1", [e.id]);
  });
  const invalidated = existing.length ? await invalidateForDocuments(sql, [e.id], `${e.title} was re-ingested`) : 0;
  return {
    id: e.id,
    status: existing.length ? "updated" : "added",
    chunks: chunks.length,
    embedded: chunks.length - fromCache,
    reusedVectors: fromCache,
    parseMs,
    costUsd: usage.costUsd,
    invalidatedAnswers: invalidated,
  };
}

/** Marks `oldId` superseded by `newId`, removes it from default search, and invalidates answers that cited it. */
export async function supersede(sql: Sql, oldId: string, newId: string): Promise<number> {
  const rows = await sql.query<{ status: string; title: string }>("select status, title from documents where id = $1", [oldId]);
  if (!rows.length || rows[0].status === "superseded") return 0;
  await sql.tx(async (q) => {
    await q.query("update documents set status = 'superseded' where id = $1", [oldId]);
    await q.query("update chunks set status = 'superseded' where document_id = $1", [oldId]);
  });
  return invalidateForDocuments(sql, [oldId], `${rows[0].title} was superseded by ${newId}`);
}

/** Recomputes BM25 statistics over current chunks: document frequency per word stem, chunk count, average length. */
export async function refreshTermStats(sql: Sql): Promise<void> {
  await sql.tx(async (q) => {
    await q.query("delete from term_stats");
    await q.query("insert into term_stats (lexeme, df) select word, ndoc from ts_stat($$select tsv from chunks where status = 'current'$$)");
    await q.query("delete from corpus_stats");
    await q.query("insert into corpus_stats (id, n, avg_len) select 1, count(*), coalesce(avg(len), 1) from chunks where status = 'current'");
  });
}

export interface SyncReport {
  results: IngestResult[];
  removed: string[];
  superseded: string[];
  invalidatedAnswers: number;
  costUsd: number;
  ms: number;
}

/**
 * Brings the index in line with a manifest: ingests new and changed documents,
 * applies supersessions, and (when `prune` is set) removes documents no longer listed.
 */
export async function syncCorpus(sql: Sql, entries: DocEntry[], opts: { prune?: boolean; onProgress?: (r: IngestResult) => void } = {}): Promise<SyncReport> {
  const t0 = performance.now();
  const all = new Map(entries.map((e) => [e.id, e]));
  const results: IngestResult[] = [];
  for (const e of entries) {
    let r: IngestResult;
    try {
      r = await ingestDocument(sql, e, familyOf(e, all));
    } catch (err) {
      r = { id: e.id, status: "failed", chunks: 0, embedded: 0, reusedVectors: 0, parseMs: 0, costUsd: 0, error: (err as Error).message };
    }
    results.push(r);
    opts.onProgress?.(r);
  }
  let invalidated = results.reduce((n, r) => n + (r.invalidatedAnswers ?? 0), 0);
  const superseded: string[] = [];
  for (const e of entries) {
    if (e.supersedes) {
      const n = await supersede(sql, e.supersedes, e.id);
      invalidated += n;
      superseded.push(e.supersedes);
    }
  }
  const removed: string[] = [];
  if (opts.prune) {
    const ids = (await sql.query<{ id: string }>("select id from documents")).map((r) => r.id);
    for (const id of ids.filter((id) => !all.has(id))) {
      invalidated += await invalidateForDocuments(sql, [id], `${id} was removed`);
      await sql.query("delete from documents where id = $1", [id]);
      removed.push(id);
    }
  }
  await refreshTermStats(sql);
  return { results, removed, superseded, invalidatedAnswers: invalidated, costUsd: results.reduce((n, r) => n + r.costUsd, 0), ms: Math.round(performance.now() - t0) };
}

export function loadManifest(file = join(/*turbopackIgnore: true*/ CORPUS(), "manifest.json")): DocEntry[] {
  return JSON.parse(readFileSync(file, "utf8")) as DocEntry[];
}
