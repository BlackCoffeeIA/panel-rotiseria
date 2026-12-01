import "server-only";
import { REQUIRED_SCHEMA_VERSION } from "@/lib/config";
import { hashPassword } from "@/lib/auth/password";
import { generateTemporaryPassword } from "@/lib/auth/temporary-password";
import { query, withTransaction } from "@/lib/db/pool";
import { getSchemaVersion } from "@/lib/db/schema";
import { insertUser } from "@/lib/repositories/users";

export const FIRST_ADMIN_USERNAME = "admin";

// Clave fija para que dos procesos del panel arrancando a la vez no creen dos administradores.
const FIRST_ADMIN_LOCK = 4_243_001;

/**
 * Instalación nueva: si la base no tiene NINGÚN usuario (ni borrado), crea `admin` con una contraseña provisoria
 * aleatoria y la devuelve para mostrarla una sola vez en los logs. Nunca hay una contraseña fija ni en el repositorio:
 * cada instalación tiene la suya y el panel obliga a cambiarla al entrar. Devuelve null si ya hay usuarios.
 */
export async function createFirstAdminIfNoUsers(): Promise<{ username: string; password: string } | null> {
  const schema = await getSchemaVersion();
  if (schema === null || schema < REQUIRED_SCHEMA_VERSION) throw new Error("la base necesita migraciones pendientes");

  const password = generateTemporaryPassword();
  const passwordHash = await hashPassword(password);
  return withTransaction(async (client) => {
    await query("SELECT pg_advisory_xact_lock($1)", [FIRST_ADMIN_LOCK], client);
    const existing = await query("SELECT 1 FROM users LIMIT 1", [], client);
    if (existing.rowCount) return null;

    const id = await insertUser(
      { username: FIRST_ADMIN_USERNAME, displayName: "Administrador", role: "ADMIN", passwordHash, mustChangePassword: true },
      client,
    );
    await query(
      `INSERT INTO audit_log (actor_type, action, entity_type, entity_id, after_data)
       VALUES ('SYSTEM', 'user.first_admin', 'user', $1, jsonb_build_object('username', $2::text, 'role', 'ADMIN'))`,
      [String(id), FIRST_ADMIN_USERNAME],
      client,
    );
    return { username: FIRST_ADMIN_USERNAME, password };
  });
}

/**
 * Mensaje para la terminal. Es la ÚNICA contraseña que el sistema escribe en un log (excepción
 * deliberada): es provisoria, de un solo uso y deja de valer al cambiarla.
 */
export function firstAdminBanner(admin: { username: string; password: string }): string {
  const lines = [
    "PRIMER INGRESO AL PANEL",
    "",
    `  Usuario:               ${admin.username}`,
    `  Contraseña provisoria: ${admin.password}`,
    "",
    "Al entrar el panel te va a pedir que elijas una contraseña propia.",
    "Si perdés esta, generá otra con:",
    "  scripts/reset-password.sh admin",
  ];
  const width = Math.max(...lines.map((line) => line.length)) + 4;
  const border = "=".repeat(width);
  return ["", border, ...lines.map((line) => `  ${line}`), border, ""].join("\n");
}
