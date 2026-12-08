import { guardMutation, json, sessionCookie } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const guard = await guardMutation(request);
  if ("response" in guard) return guard.response;
  return json(200, { ok: true }, { "Set-Cookie": sessionCookie("", 0, request) });
}
