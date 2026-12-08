// Compares two questions the way the semantic cache would if the first one's answer
// were stored: their similarity, their key terms, and whether a search for each
// finds the same evidence. Changes nothing in the database.
import { groupsFor } from "@/lib/access";
import { keyTerms, sameKeyTerms } from "@/lib/cache/semantic";
import { config } from "@/lib/config";
import { db } from "@/lib/db/client";
import { embedAll } from "@/lib/embeddings";
import { formatQuery, models } from "@/lib/gemini";
import { fail, guardPost, json, roleFrom } from "@/lib/http";
import { allStored, recordToolCall, toolRefusal } from "@/lib/limits";
import { hybridSearch, hydrate } from "@/lib/search/search";

export async function POST(request: Request) {
  const refused = guardPost(request);
  if (refused) return refused;
  try {
    const body = (await request.json().catch(() => ({}))) as { a?: string; b?: string; role?: string; threshold?: number };
    const a = String(body.a ?? "").trim().slice(0, 400);
    const b = String(body.b ?? "").trim().slice(0, 400);
    if (!a || !b) return json({ error: "Enter two questions." }, 400);
    const threshold = Number.isFinite(body.threshold) ? Number(body.threshold) : config().CACHE_SIMILARITY;
    const sql = await db();
    const texts = [formatQuery(a), formatQuery(b)];
    const refused = await toolRefusal(sql, request, !(await allStored(sql, models().embedModel, texts)));
    if (refused) return json({ error: refused }, 429);
    const { vectors, usage } = await embedAll(sql, texts);
    await recordToolCall(sql, request, `cache check: ${a} | ${b}`, roleFrom(body.role), usage);
    const similarity = vectors[0].reduce((s, x, i) => s + x * vectors[1][i], 0);
    const groups = groupsFor(roleFrom(body.role));
    const [ra, rb] = await Promise.all([hybridSearch(sql, a, vectors[0], { groups }, 5), hybridSearch(sql, b, vectors[1], { groups }, 5)]);
    const topA = ra.hits.slice(0, 3).map((h) => h.id);
    const setB = new Set(rb.hits.map((h) => h.id));
    const shared = topA.filter((id) => setB.has(id));
    const rows = await hydrate(sql, [...new Set([...topA, ...rb.hits.map((h) => h.id)])]);
    const title = new Map(rows.map((r) => [r.id, `${r.title} — ${r.section || "start"}`]));
    const passSim = similarity >= threshold;
    const passKeys = sameKeyTerms(a, b);
    const passEvidence = shared.length > 0;
    return json({
      similarity,
      threshold,
      keyTerms: { a: keyTerms(a), b: keyTerms(b), match: passKeys },
      evidence: { a: topA.map((id) => title.get(id)), b: rb.hits.map((h) => title.get(h.id)), shared: shared.map((id) => title.get(id)), match: passEvidence },
      decisions: {
        similarity: passSim ? "hit" : "miss",
        keyTerms: passSim && passKeys ? "hit" : "miss",
        guarded: passSim && passKeys && passEvidence ? "hit" : "miss",
      },
    });
  } catch (err) {
    return fail(err);
  }
}
