// An operator approves or rejects a paused refund. The run resumes on the next free worker.
import { z } from "zod";
import { apiDb, errorResponse } from "@/lib/api";
import { guardMutation, json, readJson } from "@/lib/http";
import { decideApproval } from "@/lib/operations";
import { kick } from "@/lib/kick";

export const dynamic = "force-dynamic";

const Body = z.object({ decision: z.enum(["approve", "reject"]), note: z.string().trim().max(500).optional() }).strict();

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await guardMutation(request);
  if ("response" in guard) return guard.response;
  try {
    const { id } = await params;
    if (!/^apr_[\w]{1,60}$/.test(id)) return json(400, { error: "invalid approval id" });
    const body = Body.safeParse(await readJson(request));
    if (!body.success) return json(400, { error: "decision must be approve or reject", issues: body.error.issues });
    const db = await apiDb();
    const result = await decideApproval(db, id, body.data.decision === "approve", guard.operator.name, body.data.note || null);
    await kick(db);
    return json(200, { ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
