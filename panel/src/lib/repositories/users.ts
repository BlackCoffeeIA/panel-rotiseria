import "server-only";
import { query, type Queryable } from "@/lib/db/pool";
import type { Role } from "@/lib/auth/permissions";

export interface UserRecord {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  isActive: boolean;
  mustChangePassword: boolean;
}

export interface UserWithHash extends UserRecord {
  passwordHash: string;
}

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  is_active: boolean;
  must_change_password: boolean;
  password_hash: string;
}

function toUser(row: UserRow): UserWithHash {
  return {
    id: Number(row.id),
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    isActive: row.is_active,
    mustChangePassword: row.must_change_password,
    passwordHash: row.password_hash,
  };
}

export async function findUserByUsername(username: string, db?: Queryable): Promise<UserWithHash | null> {
  const result = await query<UserRow>(
    `SELECT id, username, display_name, role, is_active, must_change_password, password_hash
       FROM users WHERE username = $1 AND deleted_at IS NULL`,
    [username],
    db,
  );
  return result.rows[0] ? toUser(result.rows[0]) : null;
}

export async function touchLastLogin(userId: number, db?: Queryable): Promise<void> {
  await query("UPDATE users SET last_login_at = now() WHERE id = $1", [userId], db);
}

// ---------- Gestión de usuarios (Configuración → Usuarios, solo ADMIN) ----------

export interface UserListItem extends UserRecord {
  lastLoginAt: string | null;
  version: number;
}

interface UserListRow {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: Date | null;
  version: number;
}

const toListItem = (row: UserListRow): UserListItem => ({
  id: Number(row.id),
  username: row.username,
  displayName: row.display_name,
  role: row.role,
  isActive: row.is_active,
  mustChangePassword: row.must_change_password,
  lastLoginAt: row.last_login_at ? row.last_login_at.toISOString() : null,
  version: row.version,
});

const LIST_COLUMNS = "id, username, display_name, role, is_active, must_change_password, last_login_at, version";

export async function listUsers(db?: Queryable): Promise<UserListItem[]> {
  const result = await query<UserListRow>(`SELECT ${LIST_COLUMNS} FROM users WHERE deleted_at IS NULL ORDER BY is_active DESC, display_name`, [], db);
  return result.rows.map(toListItem);
}

export async function insertUser(
  input: { username: string; displayName: string; role: Role; passwordHash: string; mustChangePassword: boolean },
  db: Queryable,
): Promise<number> {
  const result = await query<{ id: string }>(
    "INSERT INTO users (username, display_name, password_hash, role, must_change_password) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    [input.username, input.displayName, input.passwordHash, input.role, input.mustChangePassword],
    db,
  );
  return Number(result.rows[0]!.id);
}

export async function lockUser(id: number, db: Queryable): Promise<UserListItem | null> {
  const result = await query<UserListRow>(`SELECT ${LIST_COLUMNS} FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id], db);
  return result.rows[0] ? toListItem(result.rows[0]) : null;
}

/** Bloquea a los administradores activos (para garantizar que siempre quede al menos uno). */
export async function lockActiveAdminIds(db: Queryable): Promise<number[]> {
  const result = await query<{ id: string }>("SELECT id FROM users WHERE role = 'ADMIN' AND is_active ORDER BY id FOR UPDATE", [], db);
  return result.rows.map((row) => Number(row.id));
}

export async function updateUserRow(id: number, input: { displayName: string; role: Role; isActive: boolean }, db: Queryable): Promise<number> {
  const result = await query<{ version: number }>(
    "UPDATE users SET display_name = $2, role = $3, is_active = $4, version = version + 1 WHERE id = $1 RETURNING version",
    [id, input.displayName, input.role, input.isActive],
    db,
  );
  return result.rows[0]!.version;
}

/** Baja lógica: el usuario queda inactivo y fuera de la lista; la fila se conserva para la auditoría. */
export async function markUserDeleted(id: number, db: Queryable): Promise<void> {
  await query("UPDATE users SET deleted_at = now(), is_active = false, version = version + 1 WHERE id = $1", [id], db);
}

/** `mustChangePassword`: la contraseña es provisoria (la asignó otra persona) y hay que cambiarla al entrar. */
export async function setUserPassword(id: number, passwordHash: string, mustChangePassword: boolean, db: Queryable): Promise<void> {
  await query(
    `UPDATE users SET password_hash = $2, must_change_password = $3, password_changed_at = now(), version = version + 1
      WHERE id = $1`,
    [id, passwordHash, mustChangePassword],
    db,
  );
}

/** Hash actual de un usuario vigente, bloqueado para cambiar su propia contraseña. */
export async function lockPasswordHash(id: number, db: Queryable): Promise<string | null> {
  const result = await query<{ password_hash: string }>(
    "SELECT password_hash FROM users WHERE id = $1 AND deleted_at IS NULL AND is_active FOR UPDATE",
    [id],
    db,
  );
  return result.rows[0]?.password_hash ?? null;
}
