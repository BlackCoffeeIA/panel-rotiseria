import "server-only";
import { query, type Queryable } from "@/lib/db/pool";

export async function recordLoginAttempt(
  input: { username: string; ip: string; succeeded: boolean },
  db?: Queryable,
): Promise<void> {
  await query(
    "INSERT INTO login_attempts (username, ip, succeeded) VALUES ($1, $2, $3)",
    [input.username.slice(0, 64), input.ip.slice(0, 64), input.succeeded],
    db,
  );
}

/** Intentos fallidos recientes por usuario y por IP (respaldo cuando Redis no responde). */
export async function countRecentFailures(
  input: { username: string; ip: string; windowSeconds: number },
  db?: Queryable,
): Promise<{ byUser: number; byIp: number }> {
  const result = await query<{ by_user: string; by_ip: string }>(
    `SELECT
       count(*) FILTER (WHERE username = $1) AS by_user,
       count(*) FILTER (WHERE ip = $2)       AS by_ip
     FROM login_attempts
     WHERE NOT succeeded
       AND created_at > now() - make_interval(secs => $3)
       AND (username = $1 OR ip = $2)`,
    [input.username, input.ip, input.windowSeconds],
    db,
  );
  const row = result.rows[0];
  return { byUser: Number(row?.by_user ?? 0), byIp: Number(row?.by_ip ?? 0) };
}
