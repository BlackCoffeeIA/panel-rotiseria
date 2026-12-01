import { createHash, randomBytes } from "node:crypto";

/** Token de sesión: 256 bits aleatorios en base64url. Solo viaja en la cookie. */
export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Identificador guardado en la base: SHA-256 (hex) del token. */
export function sessionIdFromToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Formato válido de token, para descartar cookies basura sin consultar la base. */
export function isWellFormedToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}
