// Every console page needs a signed-in operator. API routes check for themselves (they answer
// 401 JSON, and the intake API also accepts an API key), so the proxy only guards pages.
import { NextResponse, type NextRequest } from "next/server";
import { authSettings, SESSION_COOKIE, verifySession } from "@/lib/auth";

export async function proxy(request: NextRequest) {
  const operator = await verifySession(request.cookies.get(SESSION_COOKIE)?.value, authSettings().secret);
  if (operator) return NextResponse.next();
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = request.nextUrl.pathname === "/" ? "" : `?next=${encodeURIComponent(request.nextUrl.pathname)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [{ source: "/((?!api/|login|_next/static|_next/image|icon.svg|favicon.ico).*)" }],
};
