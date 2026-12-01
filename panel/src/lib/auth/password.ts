import { hash, verify } from "@node-rs/argon2";

// argon2id (algoritmo por defecto de @node-rs/argon2; un test lo verifica) con los parámetros
// mínimos recomendados por OWASP: 19 MiB, 2 iteraciones, 1 hilo.
// Sin `server-only`: también lo usa el script de creación de usuarios (scripts/create-user.ts).
const ARGON2_OPTIONS = {
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | undefined;

/**
 * Verifica contra un hash ficticio cuando el usuario no existe o está inactivo,
 * para que el tiempo de respuesta no revele qué usuarios existen.
 */
export async function verifyDummyPassword(password: string): Promise<false> {
  dummyHash ??= hashPassword("panel-dummy-password-for-timing");
  await verifyPassword(await dummyHash, password);
  return false;
}

/** Reglas de contraseña nueva. Devuelve el mensaje de error o null si es válida. */
export function validateNewPassword(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`;
  if (password.length > PASSWORD_MAX_LENGTH) return `La contraseña no puede superar ${PASSWORD_MAX_LENGTH} caracteres.`;
  if (password.trim() !== password) return "La contraseña no puede empezar ni terminar con espacios.";
  return null;
}
