// The documents this user may read. Restricted documents are not listed at all: even
// a title ("Project Kestrel acquisition memo") can be confidential. Only a count is shown.
import { groupsFor } from "@/lib/access";
import { db } from "@/lib/db/client";
import { fail, json, roleFrom } from "@/lib/http";

export async function GET(request: Request) {
  try {
    const role = roleFrom(new URL(request.url).searchParams.get("role"));
    const sql = await db();
    const docs = await sql.query(
      `select id, family, version, title, type, format, department, access, to_char(effective_date, 'YYYY-MM-DD') as effective_date, policy_number, summary,
              supersedes, status, pages, chunk_count, parse_ms, ingested_at::text
         from documents where access && $1::text[] order by type, title`,
      [groupsFor(role)],
    );
    const [{ hidden }] = await sql.query<{ hidden: number }>("select count(*)::int as hidden from documents where not (access && $1::text[])", [groupsFor(role)]);
    return json({ role, documents: docs, hidden });
  } catch (err) {
    return fail(err);
  }
}
