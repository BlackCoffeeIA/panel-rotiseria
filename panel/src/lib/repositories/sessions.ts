import "server-only";
import { query, type Queryable } from "@/lib/db/pool";
import type { Role } from "@/lib/auth/permissions";

export interface SessionRecord {
  sessionId: string;
  expiresAt: Date;
  absoluteExpiresAt: Date;
  lastUsedAt: Date;
  user: { id: number; username: string; displayName: string; role: Role; mustChangePassword: boolean };
}

interface SessionRow {
  id: string;
  expires_at: Date;
  absolute_expires_at: Date;
  last_used_at: Date;
  user_id: string;
  username: string;
  display_name: string;
  role: Role;
  must_change_password: boolean;
}

export async function insertSession(
  input: {
    sessionId: string;
    userId: number;
    expiresAt: Date;
    absoluteExpiresAt: Date;
    userAgent: string | null;
    ip: string | null;
  },
  db?: Queryable,
): Promise<void> {
  await query(
    `INSERT INTO sessions (id, user_id, expires_at, absolute_expires_at, user_agent, ip)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [input.sessionId, input.userId, input.expiresAt, input.absoluteExpiresAt, input.userAgent, input.ip],
    db,
  );
}

/** Sesión vigente de un usuario activo, o null. */
export async function findValidSession(sessionId: string, db?: Queryable): Promise<SessionRecord | null> {
  const result = await query<SessionRow>(
    `SELECT s.id, s.expires_at, s.absolute_expires_at, s.last_used_at,
            u.id AS user_id, u.username, u.display_name, u.role, u.must_change_password
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.id = $1
        AND s.expires_at > now()
        AND s.absolute_expires_at > now()
        AND u.is_active`,
    [sessionId],
    db,
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    sessionId: row.id,
    expiresAt: row.expires_at,
    absoluteExpiresAt: row.absolute_expires_at,
    lastUsedAt: row.last_used_at,
    user: {
      id: Number(row.user_id),
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      mustChangePassword: row.must_change_password,
    },
  };
}

export async function extendSession(sessionId: string, expiresAt: Date, db?: Queryable): Promise<void> {
  await query(
    `UPDATE sessions
        SET expires_at = LEAST($2, absolute_expires_at), last_used_at = now()
      WHERE id = $1`,
    [sessionId, expiresAt],
    db,
  );
}

export async function deleteSession(sessionId: string, db?: Queryable): Promise<void> {
  await query("DELETE FROM sessions WHERE id = $1", [sessionId], db);
}

export async function deleteSessionsForUser(userId: number, db?: Queryable): Promise<void> {
  await query("DELETE FROM sessions WHERE user_id = $1", [userId], db);
}

/** Cierra las demás sesiones del usuario (al cambiar su propia contraseña conserva la actual). */
export async function deleteOtherSessionsForUser(userId: number, keepSessionId: string, db?: Queryable): Promise<void> {
  await query("DELETE FROM sessions WHERE user_id = $1 AND id <> $2", [userId, keepSessionId], db);
}

/** Limpieza oportunista de sesiones vencidas. */
export async function deleteExpiredSessions(db?: Queryable): Promise<number> {
  const result = await query(
    "DELETE FROM sessions WHERE expires_at <= now() OR absolute_expires_at <= now()",
    [],
    db,
  );
  return result.rowCount ?? 0;
}
