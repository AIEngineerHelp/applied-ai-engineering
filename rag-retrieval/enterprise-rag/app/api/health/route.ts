import { db } from "@/lib/db/client";
import { json } from "@/lib/http";

export async function GET() {
  try {
    const sql = await db();
    const [r] = await sql.query<{ chunks: number; documents: number }>("select (select count(*)::int from chunks) as chunks, (select count(*)::int from documents) as documents");
    return json({ ok: true, database: sql.kind, ...r });
  } catch (err) {
    return json({ ok: false, error: (err as Error).message }, 503);
  }
}
