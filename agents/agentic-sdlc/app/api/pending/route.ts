// Runs waiting at a human gate: a local `npm run sdlc` started without --approve flags.
import { pendingRuns } from "@/lib/pending";
import { isLocal } from "@/lib/local-only";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isLocal(request)) return Response.json({ runs: [] });
  return Response.json({ runs: pendingRuns() });
}
