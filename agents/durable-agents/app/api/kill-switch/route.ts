// Engages or releases the kill switch for all side effects (refunds, emails, ticket updates).
import { z } from "zod";
import { apiDb, errorResponse } from "@/lib/api";
import { guardMutation, json, readJson } from "@/lib/http";
import { setKillSwitch } from "@/lib/operations";
import { kick } from "@/lib/kick";

export const dynamic = "force-dynamic";

const Body = z.object({ engaged: z.boolean(), reason: z.string().trim().max(300).optional() }).strict();

export async function POST(request: Request) {
  const guard = await guardMutation(request);
  if ("response" in guard) return guard.response;
  try {
    const body = Body.safeParse(await readJson(request));
    if (!body.success) return json(400, { error: "engaged must be true or false" });
    const db = await apiDb();
    const result = await setKillSwitch(db, body.data.engaged, guard.operator.name, body.data.reason || null);
    await kick(db);
    return json(200, { ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
