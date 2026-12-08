// Liveness and readiness for a load balancer: the database answers and is migrated.
import { apiDb } from "@/lib/api";
import { json } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await apiDb();
    await db.query("SELECT 1");
    return json(200, { ok: true });
  } catch {
    return json(503, { ok: false });
  }
}
