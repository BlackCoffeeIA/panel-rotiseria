import { describe, expect, it } from "vitest";
import { sessionCookieName, sessionExpiries, shouldExtend, SESSION_POLICY } from "@/lib/auth/session-policy";

describe("política de sesiones", () => {
  const now = new Date("2026-10-11T12:00:00-03:00");

  it("vencimiento por inactividad y absoluto según rol", () => {
    const admin = sessionExpiries("ADMIN", now);
    expect(admin.expiresAt.getTime() - now.getTime()).toBe(12 * 3600_000);
    expect(admin.absoluteExpiresAt.getTime() - now.getTime()).toBe(7 * 86400_000);
    const kitchen = sessionExpiries("KITCHEN", now);
    expect(kitchen.absoluteExpiresAt > admin.absoluteExpiresAt).toBe(true);
  });

  it("la inactividad nunca supera el vencimiento absoluto", () => {
    for (const policy of Object.values(SESSION_POLICY)) {
      expect(policy.idleMs).toBeLessThanOrEqual(policy.absoluteMs);
    }
  });

  it("solo extiende tras el intervalo mínimo", () => {
    expect(shouldExtend(new Date(now.getTime() - 60_000), now)).toBe(false);
    expect(shouldExtend(new Date(now.getTime() - 6 * 60_000), now)).toBe(true);
  });

  it("usa prefijo __Host- con HTTPS", () => {
    expect(sessionCookieName(true)).toBe("__Host-lc_session");
    expect(sessionCookieName(false)).toBe("lc_session");
  });
});
