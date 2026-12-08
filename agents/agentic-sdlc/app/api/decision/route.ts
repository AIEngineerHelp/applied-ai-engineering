// Records a human decision for a waiting run. The CLI polls for this file and continues.
// Local only, and only for a run that is actually waiting at that gate.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isLocal } from "@/lib/local-only";
import { runsDir } from "@/lib/pending";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isLocal(request)) return Response.json({ error: "decisions can only be made on the machine running the CLI" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { runId?: string; gate?: string; approved?: boolean; by?: string; note?: string } | null;
  if (!body || typeof body.runId !== "string" || !/^[\w-]{1,80}$/.test(body.runId)) return Response.json({ error: "invalid runId" }, { status: 400 });
  if (body.gate !== "spec" && body.gate !== "merge") return Response.json({ error: "gate must be spec or merge" }, { status: 400 });
  if (typeof body.approved !== "boolean") return Response.json({ error: "approved must be true or false" }, { status: 400 });
  const dir = join(runsDir(), body.runId);
  const pending = join(dir, "pending.json");
  if (!existsSync(/*turbopackIgnore: true*/ pending) || JSON.parse(readFileSync(/*turbopackIgnore: true*/ pending, "utf8")).gate !== body.gate) return Response.json({ error: "that run is not waiting at this gate" }, { status: 409 });
  const decision = {
    approved: body.approved,
    by: (typeof body.by === "string" && body.by.trim().slice(0, 60)) || "you (human reviewer, web app)",
    note: typeof body.note === "string" ? body.note.slice(0, 500) : "",
  };
  writeFileSync(/*turbopackIgnore: true*/ join(dir, `decision-${body.gate}.json`), JSON.stringify(decision, null, 2));
  return Response.json({ ok: true });
}
