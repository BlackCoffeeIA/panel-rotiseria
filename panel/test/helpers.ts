import { randomBytes } from "node:crypto";
import pg from "pg";
import { hashPassword } from "@/lib/auth/password";
import type { Role } from "@/lib/auth/permissions";

/** Los tests de integración solo corren contra una base cuyo nombre termina en `_test`. */
export const INTEGRATION_ENABLED = (process.env.PGDATABASE ?? "").endsWith("_test");

let pool: pg.Pool | undefined;
export function testDb(): pg.Pool {
  pool ??= new pg.Pool({ max: 2 });
  return pool;
}

export async function closeTestDb(): Promise<void> {
  await pool?.end();
  pool = undefined;
}

/** Crea un usuario con nombre único (la base de test se descarta al final del script). */
export async function createTestUser(role: Role, options: { password?: string; active?: boolean; mustChangePassword?: boolean } = {}) {
  const username = `t_${role.toLowerCase()}_${randomBytes(4).toString("hex")}`;
  const password = options.password ?? `clave-de-prueba-${randomBytes(4).toString("hex")}`;
  const result = await testDb().query<{ id: string }>(
    `INSERT INTO users (username, display_name, password_hash, role, is_active, must_change_password)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [username, `Prueba ${role}`, await hashPassword(password), role, options.active ?? true, options.mustChangePassword ?? false],
  );
  return { id: Number(result.rows[0]!.id), username, password, role };
}

/** IP única por test para que el rate limit por IP no se mezcle entre casos. */
export function uniqueIp(): string {
  const bytes = randomBytes(3);
  return `10.${bytes[0]}.${bytes[1]}.${bytes[2]}`;
}
