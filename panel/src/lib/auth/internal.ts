import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { errorResponse } from "@/lib/auth/api";
import { assertSchemaVersion } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";

/** Largo mínimo del token compartido bot ↔ panel. */
export const MIN_INTERNAL_TOKEN_LENGTH = 32;

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Compara el token sin filtrar información por tiempos. Sin token configurado (o corto), el canal queda cerrado. */
export function isInternalTokenValid(header: string | null, configured: string | undefined): boolean {
  if (!configured || configured.length < MIN_INTERNAL_TOKEN_LENGTH) return false;
  const match = /^Bearer (\S+)$/.exec(header ?? "");
  if (!match) return false;
  return timingSafeEqual(digest(match[1]!), digest(configured));
}

type RouteParams = Record<string, string | string[]>;

/**
 * Endpoints que solo usa el bot, por la red interna de Docker. No usan cookie de sesión ni Origin:
 * exigen `Authorization: Bearer <BOT_INTERNAL_TOKEN>`. El reverse proxy de producción no debe exponer /api/internal.
 */
export function internalHandler<P extends RouteParams = RouteParams>(handler: (request: NextRequest, params: P) => Promise<Response>) {
  return async (request: NextRequest, routeContext: { params: Promise<P> }): Promise<Response> => {
    try {
      if (!isInternalTokenValid(request.headers.get("authorization"), process.env.BOT_INTERNAL_TOKEN)) {
        throw new AppError("UNAUTHENTICATED", 401, "Token interno inválido.");
      }
      await assertSchemaVersion();
      const response = await handler(request, ((await routeContext?.params) ?? {}) as P);
      response.headers.set("Cache-Control", "no-store");
      return response;
    } catch (error) {
      return errorResponse(error);
    }
  };
}
