import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE_DEV, SESSION_COOKIE_SECURE } from "@/lib/auth/session-policy";

/**
 * Redirección OPTIMISTA (Next 16 `proxy`, ex middleware): si no hay cookie de sesión,
 * manda al login sin tocar la base. NO es una medida de seguridad: cada página y
 * endpoint valida la sesión y el permiso en el servidor.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSessionCookie =
    request.cookies.has(SESSION_COOKIE_SECURE) || request.cookies.has(SESSION_COOKIE_DEV);

  if (!hasSessionCookie && pathname !== "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // Excluye API (responden 401 en JSON), assets de Next y archivos públicos.
  matcher: ["/((?!api|_next/static|_next/image|branding|favicon.ico|.*\\.(?:png|jpg|jpeg|webp|svg|ico)$).*)"],
};
