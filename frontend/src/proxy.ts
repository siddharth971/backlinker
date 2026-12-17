import { NextRequest, NextResponse } from "next/server";

const PROTECTED_PREFIXES = [
  "/overview",
  "/websites",
  "/seo-audit",
  "/backlinks",
  "/referring-domains",
  "/opportunities",
  "/competitors",
  "/submissions",
  "/automation",
  "/reports",
  "/settings",
  "/admin",
];

const AUTH_ROUTES = ["/login", "/register"];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const hasSessionFlag =
    request.cookies.get("linkpilot_session")?.value === "1";

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  if (isProtected && !hasSessionFlag) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  const isAuthPage = AUTH_ROUTES.includes(pathname);
  if (isAuthPage && hasSessionFlag) {
    return NextResponse.redirect(new URL("/overview", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
