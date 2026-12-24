import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic check only: send visitors without a session cookie to the sign-in page.
 * The real check (is the session valid, is the user active) runs in getCtx() on every page and action.
 */
export function proxy(req: NextRequest) {
  if (!req.cookies.has("erp_session")) {
    const url = new URL("/login", req.nextUrl);
    if (req.nextUrl.pathname !== "/") url.searchParams.set("next", req.nextUrl.pathname + req.nextUrl.search);
    return NextResponse.redirect(url);
  }
  // Pass the path on so getCtx() can check it against the user's responsibilities.
  const headers = new Headers(req.headers);
  headers.set("x-erp-path", req.nextUrl.pathname);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  // api/ is for other systems, which send a key instead of a cookie; src/domain/api.ts checks it.
  matcher: ["/((?!api/|login|forgot-password|_next/static|_next/image|favicon.ico|brand/).*)"],
};
