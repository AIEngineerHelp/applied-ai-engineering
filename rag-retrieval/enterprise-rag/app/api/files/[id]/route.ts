// Serves an original file (PDF, DOCX, HTML, Markdown or CSV) after the same access check as search.
import { readFile } from "node:fs/promises";
import { groupsFor } from "@/lib/access";
import { db } from "@/lib/db/client";
import { roleFrom } from "@/lib/http";
import { servedFile } from "@/lib/ingest/pipeline";

const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  html: "text/plain; charset=utf-8",
  md: "text/plain; charset=utf-8",
  csv: "text/plain; charset=utf-8",
};

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const role = roleFrom(new URL(request.url).searchParams.get("role"));
  const sql = await db();
  const [doc] = await sql.query<{ id: string; format: string }>("select id, format from documents where id = $1 and access && $2::text[]", [id, groupsFor(role)]);
  if (!doc) return new Response("Not found", { status: 404 });
  const data = await readFile(servedFile({ id: doc.id, format: doc.format as "pdf" }));
  // HTML is served as text so a document can never run script in the app's origin.
  return new Response(new Uint8Array(data), {
    headers: { "Content-Type": TYPES[doc.format] ?? "application/octet-stream", "Content-Disposition": `${doc.format === "docx" ? "attachment" : "inline"}; filename="${doc.id}.${doc.format}"`, "X-Content-Type-Options": "nosniff" },
  });
}
