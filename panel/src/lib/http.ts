import "server-only";
import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

/**
 * ETag débil calculado sobre el contenido de la respuesta. Se calcula sobre el cuerpo (y no sobre
 * una marca de "última modificación") para no perder cambios de transacciones que confirman fuera de orden.
 */
export function contentEtag(body: unknown): string {
  return `W/"${createHash("sha256").update(JSON.stringify(body)).digest("base64url").slice(0, 27)}"`;
}

/** 304 sin cuerpo si el cliente ya tiene esta versión (polling). */
export function notModified(request: NextRequest, etag: string): NextResponse | null {
  const header = request.headers.get("if-none-match");
  if (!header || !header.split(",").some((value) => value.trim() === etag)) return null;
  return new NextResponse(null, { status: 304, headers: { ETag: etag, "Cache-Control": "no-store" } });
}

/** Respuesta JSON con ETag; 304 sin cuerpo si el cliente ya tiene ese contenido (polling). */
export function jsonWithEtag(request: NextRequest, body: unknown): NextResponse {
  const etag = contentEtag(body);
  return notModified(request, etag) ?? NextResponse.json(body, { headers: { ETag: etag, "Cache-Control": "no-store" } });
}
