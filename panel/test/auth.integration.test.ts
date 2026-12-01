import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import { sessionIdFromToken } from "@/lib/auth/tokens";
import { MAX_FAILURES_PER_USER } from "@/lib/auth/rate-limit";
import { getRedis } from "@/lib/redis/client";
import { getPool } from "@/lib/db/pool";
import { login, logout, validateSessionToken } from "@/lib/services/auth";
import { closeTestDb, createTestUser, INTEGRATION_ENABLED, testDb, uniqueIp } from "./helpers";

async function loginError(username: string, password: string, ip: string): Promise<AppError> {
  try {
    await login({ username, password }, { ip, userAgent: "vitest" });
  } catch (error) {
    return error as AppError;
  }
  throw new Error("se esperaba un rechazo");
}

describe.skipIf(!INTEGRATION_ENABLED)("servicio de autenticación (integración)", () => {
  beforeAll(async () => {
    const redis = getRedis();
    if (redis.status !== "ready") await new Promise((resolve) => redis.once("ready", resolve));
    await redis.flushdb(); // REDIS_DB de test, nunca la 0
  });

  afterAll(async () => {
    await closeTestDb();
    await getPool().end();
    getRedis().disconnect();
  });

  it("login correcto crea una sesión guardando solo el hash del token", async () => {
    const user = await createTestUser("ADMIN");
    const result = await login({ username: user.username, password: user.password }, { ip: uniqueIp(), userAgent: "vitest" });

    expect(result.user).toMatchObject({ id: user.id, role: "ADMIN" });
    const rows = await testDb().query("SELECT id FROM sessions WHERE user_id = $1", [user.id]);
    expect(rows.rows).toEqual([{ id: sessionIdFromToken(result.token) }]);
    const tokenStored = await testDb().query("SELECT 1 FROM sessions WHERE id = $1", [result.token]);
    expect(tokenStored.rowCount).toBe(0);

    const audit = await testDb().query("SELECT action FROM audit_log WHERE actor_user_id = $1", [user.id]);
    expect(audit.rows.map((r) => r.action)).toContain("auth.login");
    const lastLogin = await testDb().query("SELECT last_login_at FROM users WHERE id = $1", [user.id]);
    expect(lastLogin.rows[0].last_login_at).not.toBeNull();
  });

  it("la sesión se valida con el token y no con valores inventados", async () => {
    const user = await createTestUser("KITCHEN");
    const { token } = await login({ username: user.username, password: user.password }, { ip: uniqueIp(), userAgent: null });

    const session = await validateSessionToken(token);
    expect(session?.user).toMatchObject({ id: user.id, role: "KITCHEN" });
    expect(await validateSessionToken("A".repeat(43))).toBeNull();
    expect(await validateSessionToken("basura")).toBeNull();
    expect(await validateSessionToken(undefined)).toBeNull();
  });

  it("contraseña incorrecta y usuario inexistente responden igual (sin enumeración)", async () => {
    const user = await createTestUser("ATTENTION");
    const wrong = await loginError(user.username, "contraseña-equivocada", uniqueIp());
    const missing = await loginError("no_existe_nadie", "contraseña-equivocada", uniqueIp());
    expect(wrong).toMatchObject({ code: "INVALID_CREDENTIALS", status: 401 });
    expect(missing).toMatchObject({ code: wrong.code, status: wrong.status, message: wrong.message });
  });

  it("un usuario inactivo no puede entrar y sus sesiones dejan de valer", async () => {
    const user = await createTestUser("ATTENTION");
    const { token } = await login({ username: user.username, password: user.password }, { ip: uniqueIp(), userAgent: null });
    await testDb().query("UPDATE users SET is_active = false WHERE id = $1", [user.id]);

    expect(await validateSessionToken(token)).toBeNull();
    expect(await loginError(user.username, user.password, uniqueIp())).toMatchObject({ code: "INVALID_CREDENTIALS" });
  });

  it(`bloquea tras ${MAX_FAILURES_PER_USER} fallos aunque luego la contraseña sea correcta`, async () => {
    const user = await createTestUser("ADMIN");
    for (let i = 0; i < MAX_FAILURES_PER_USER; i++) {
      // IP distinta en cada intento: el bloqueo es por usuario.
      expect((await loginError(user.username, "mala", uniqueIp())).code).toBe("INVALID_CREDENTIALS");
    }
    const blocked = await loginError(user.username, user.password, uniqueIp());
    expect(blocked).toMatchObject({ code: "RATE_LIMITED", status: 429 });
    expect(blocked.details?.retryAfterSeconds).toBeGreaterThan(0);

    const attempts = await testDb().query(
      "SELECT count(*)::int AS n FROM login_attempts WHERE username = $1 AND NOT succeeded",
      [user.username],
    );
    expect(attempts.rows[0].n).toBe(MAX_FAILURES_PER_USER + 1);
  });

  it("una sesión vencida por inactividad no es válida", async () => {
    const user = await createTestUser("ADMIN");
    const { token } = await login({ username: user.username, password: user.password }, { ip: uniqueIp(), userAgent: null });
    await testDb().query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id = $1", [user.id]);
    expect(await validateSessionToken(token)).toBeNull();
  });

  it("extender una sesión nunca supera su vencimiento absoluto", async () => {
    const user = await createTestUser("ADMIN");
    const { token } = await login({ username: user.username, password: user.password }, { ip: uniqueIp(), userAgent: null });
    await testDb().query(
      `UPDATE sessions
          SET last_used_at = now() - interval '1 hour',
              expires_at = now() + interval '1 minute',
              absolute_expires_at = now() + interval '2 minutes'
        WHERE user_id = $1`,
      [user.id],
    );
    expect(await validateSessionToken(token)).not.toBeNull();
    const row = await testDb().query(
      "SELECT expires_at <= absolute_expires_at AS capped, last_used_at > now() - interval '1 minute' AS touched FROM sessions WHERE user_id = $1",
      [user.id],
    );
    expect(row.rows[0]).toEqual({ capped: true, touched: true });
  });

  it("logout elimina la sesión", async () => {
    const user = await createTestUser("ATTENTION");
    const { token } = await login({ username: user.username, password: user.password }, { ip: uniqueIp(), userAgent: null });
    await logout(token, user.id);
    expect(await validateSessionToken(token)).toBeNull();
    const audit = await testDb().query("SELECT action FROM audit_log WHERE actor_user_id = $1", [user.id]);
    expect(audit.rows.map((r) => r.action)).toContain("auth.logout");
  });
});
