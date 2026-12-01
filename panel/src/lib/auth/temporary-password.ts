import { randomInt } from "node:crypto";

// Sin letras ni números que se confunden al leerlos de la terminal (0/o, 1/l/i).
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/**
 * Contraseña provisoria aleatoria (CSPRNG) en 4 grupos de 4 para copiarla a mano: `k7mp-x3qa-9rtd-w2ne`.
 * ~79 bits de entropía. Sin `server-only`: también la usa scripts/create-user.ts.
 */
export function generateTemporaryPassword(): string {
  const group = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return [group(), group(), group(), group()].join("-");
}
