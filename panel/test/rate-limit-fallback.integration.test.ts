import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb, createTestUser, INTEGRATION_ENABLED, uniqueIp } from "./helpers";

// Simula Redis caído: el cliente apunta a un puerto sin servicio. Cada archivo de test corre
// en su propio proceso, así que el cliente Redis de este archivo no afecta a los demás.
process.env.REDIS_HOST = "127.0.0.1";
process.env.REDIS_PORT = "1";

describe.skipIf(!INTEGRATION_ENABLED)("rate limit con Redis caído (integración)", () => {
  afterAll(async () => {
    const { getPool } = await import("@/lib/db/pool");
    const { getRedis } = await import("@/lib/redis/client");
    await closeTestDb();
    await getPool().end();
    getRedis().disconnect();
  });

  it("sigue bloqueando usando el registro de intentos en PostgreSQL", async () => {
    const { login } = await import("@/lib/services/auth");
    const { checkLoginRateLimit, MAX_FAILURES_PER_USER } = await import("@/lib/auth/rate-limit");
    const user = await createTestUser("ADMIN");

    for (let i = 0; i < MAX_FAILURES_PER_USER; i++) {
      await expect(login({ username: user.username, password: "mala" }, { ip: uniqueIp(), userAgent: null })).rejects.toMatchObject({
        code: "INVALID_CREDENTIALS",
      });
    }
    const status = await checkLoginRateLimit(user.username, uniqueIp());
    expect(status).toMatchObject({ limited: true, source: "postgres" });

    await expect(
      login({ username: user.username, password: user.password }, { ip: uniqueIp(), userAgent: null }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED", status: 429 });
  });

  it("con Redis caído un login válido funciona igual", async () => {
    const { login } = await import("@/lib/services/auth");
    const user = await createTestUser("KITCHEN");
    const result = await login({ username: user.username, password: user.password }, { ip: uniqueIp(), userAgent: null });
    expect(result.user.role).toBe("KITCHEN");
  });
});
