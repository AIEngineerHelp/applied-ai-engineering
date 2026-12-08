// Admin actions for the document-update demo. Allowed with ADMIN_TOKEN, or locally.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { db } from "@/lib/db/client";
import { fail, guardPost, isAdmin, json } from "@/lib/http";
import { type DocEntry, loadManifest, syncCorpus } from "@/lib/ingest/pipeline";

export const maxDuration = 120;

export async function POST(request: Request) {
  const refused = guardPost(request);
  if (refused) return refused;
  if (!isAdmin(request)) return json({ error: "Admin actions are turned off on this deployment." }, 403);
  try {
    const { action } = (await request.json().catch(() => ({}))) as { action?: string };
    const sql = await db();
    const base = loadManifest();
    if (action === "apply-updates") {
      const file = join(/*turbopackIgnore: true*/ process.cwd(), "corpus", "updates", "updates.json");
      if (!existsSync(file)) return json({ error: "No updates are defined." }, 404);
      const updates = JSON.parse(readFileSync(file, "utf8")) as DocEntry[];
      const report = await syncCorpus(sql, [...base, ...updates], { prune: true });
      return json({ ok: true, applied: updates.map((u) => ({ id: u.id, title: u.title, supersedes: u.supersedes })), invalidatedAnswers: report.invalidatedAnswers, costUsd: report.costUsd });
    }
    if (action === "reset") {
      const restore = base.map((e) => e.id).filter((id) => !base.some((e) => e.supersedes === id));
      await sql.query("update documents set status = 'current' where id = any($1::text[])", [restore]);
      await sql.query("update chunks c set status = d.status from documents d where d.id = c.document_id");
      const report = await syncCorpus(sql, base, { prune: true });
      return json({ ok: true, removed: report.removed, invalidatedAnswers: report.invalidatedAnswers });
    }
    if (action === "clear-cache") {
      const rows = await sql.query("delete from answer_cache returning id");
      return json({ ok: true, cleared: rows.length });
    }
    return json({ error: "Unknown action." }, 400);
  } catch (err) {
    return fail(err);
  }
}
