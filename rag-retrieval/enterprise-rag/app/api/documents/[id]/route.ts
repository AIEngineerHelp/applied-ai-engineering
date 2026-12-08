import { groupsFor } from "@/lib/access";
import { db } from "@/lib/db/client";
import { fail, json, roleFrom } from "@/lib/http";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const role = roleFrom(new URL(request.url).searchParams.get("role"));
    const sql = await db();
    const [doc] = await sql.query("select id, title, type, format, status, access from documents where id = $1 and access && $2::text[]", [id, groupsFor(role)]);
    // A document the user may not read is reported exactly like one that does not exist.
    if (!doc) return json({ error: "Document not found." }, 404);
    const chunks = await sql.query("select id, ord, kind, section, page, tokens, text, embed_text from chunks where document_id = $1 order by ord", [id]);
    return json({ document: doc, chunks });
  } catch (err) {
    return fail(err);
  }
}
