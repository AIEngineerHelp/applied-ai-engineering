// The public demo's daily reset, called by Vercel Cron with `Authorization: Bearer $CRON_SECRET`.
// Clears tickets, runs, ledgers and checkpoints and re-seeds the demo orders with fresh dates.
import { createHash, timingSafeEqual } from "node:crypto";
import { apiDb, errorResponse } from "@/lib/api";
import { resetDemo } from "@/lib/drain";
import { json } from "@/lib/http";
import { seedDemo } from "@/lib/seed";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  if (!secret || process.env.PUBLIC_DEMO !== "1" || !timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`))) {
    return json(401, { error: "unauthorized" });
  }
  try {
    const db = await apiDb();
    await resetDemo(db);
    await seedDemo(db);
    return json(200, { ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
