import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { allowedOrigins, lanAccessEnabled } from "@/lib/config";
import { assertSchemaVersion } from "@/lib/db/schema";
import { AppError, Errors, toErrorBody } from "@/lib/errors";
import { clientIpFromHeaders } from "@/lib/auth/client-ip";
import { can, type Permission } from "@/lib/auth/permissions";
import { isLanSameOrigin, isOriginAllowed } from "@/lib/auth/origin";
import { getSessionCookieName } from "@/lib/auth/session";
import { validateSessionToken } from "@/lib/services/auth";
import type { SessionRecord } from "@/lib/repositories/sessions";

type RouteParams = Record<string, string | string[]>;

interface HandlerContext<P extends RouteParams> {
  session: SessionRecord | null;
  params: P;
}

interface ApiOptions {
  /** Sin sesión requerida (p. ej. login). La verificación de Origin igual aplica. */
  public?: boolean;
  /** Permiso exigido; si se omite y no es público, alcanza con estar autenticado. */
  permission?: Permission;
  /**
   * Permite el endpoint a quien tiene una contraseña provisoria. Solo cambio de contraseña, "quién soy" y logout:
   * todo lo demás responde 403 PASSWORD_CHANGE_REQUIRED hasta que elija una propia.
   */
  allowPendingPasswordChange?: boolean;
}

/** Convierte cualquier error en una respuesta JSON del formato acordado, sin filtrar detalles internos. */
export function errorResponse(error: unknown): NextResponse {
  if (error instanceof AppError) {
    const response = NextResponse.json(toErrorBody(error), { status: error.status });
    const retryAfter = error.details?.retryAfterSeconds;
    if (typeof retryAfter === "number") response.headers.set("Retry-After", String(retryAfter));
    return response;
  }
  console.error("[api] error inesperado:", error instanceof Error ? error.message : "desconocido");
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "Ocurrió un error inesperado. Reintentá en unos segundos." } },
    { status: 500 },
  );
}

/** Dirección del cliente (ver `clientIpFromHeaders`). Solo confiable detrás del reverse proxy. */
export function clientIp(request: NextRequest): string {
  return clientIpFromHeaders(request.headers.get("x-forwarded-for"), request.headers.get("x-real-ip"));
}

/**
 * Envuelve un route handler con: verificación de Origin en mutaciones, esquema al día,
 * sesión, permiso y traducción de errores.
 */
export function apiHandler<P extends RouteParams = RouteParams>(
  options: ApiOptions,
  handler: (request: NextRequest, context: HandlerContext<P>) => Promise<Response>,
) {
  return async (request: NextRequest, routeContext: { params: Promise<P> }): Promise<Response> => {
    try {
      const origin = request.headers.get("origin");
      const lanOrigin = lanAccessEnabled() && isLanSameOrigin(origin, request.headers.get("host"));
      if (!lanOrigin && !isOriginAllowed(request.method, origin, allowedOrigins())) {
        throw Errors.originMismatch();
      }
      await assertSchemaVersion();

      let session: SessionRecord | null = null;
      if (!options.public) {
        session = await validateSessionToken(request.cookies.get(getSessionCookieName())?.value);
        if (!session) throw Errors.unauthenticated();
        if (session.user.mustChangePassword && !options.allowPendingPasswordChange) throw Errors.passwordChangeRequired();
        if (options.permission && !can(session.user.role, options.permission)) throw Errors.forbidden();
      }

      const params = (await routeContext?.params) ?? ({} as P);
      const response = await handler(request, { session, params });
      // Por defecto sin caché; un handler puede fijar otra política (p. ej. imágenes inmutables).
      if (!response.headers.has("Cache-Control")) response.headers.set("Cache-Control", "no-store");
      return response;
    } catch (error) {
      return errorResponse(error);
    }
  };
}

/** Lee el cuerpo JSON o lanza 400. */
export async function readJson(request: NextRequest): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw Errors.badRequest("El cuerpo debe ser JSON válido.");
  }
}
