import type { Role } from "@/lib/auth/permissions";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/**
 * Duración de sesiones por rol:
 * - idle: vence tras ese tiempo sin uso (se extiende con cada uso).
 * - absolute: vence siempre tras ese tiempo desde el login.
 * La tablet de cocina queda logueada más tiempo para no interrumpir el servicio.
 */
export const SESSION_POLICY: Record<Role, { idleMs: number; absoluteMs: number }> = {
  ADMIN: { idleMs: 12 * HOUR, absoluteMs: 7 * DAY },
  ATTENTION: { idleMs: 12 * HOUR, absoluteMs: 7 * DAY },
  KITCHEN: { idleMs: 7 * DAY, absoluteMs: 30 * DAY },
};

/** Para no escribir en la base en cada petición: solo se extiende si pasó este intervalo. */
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export function sessionExpiries(role: Role, now: Date = new Date()) {
  const policy = SESSION_POLICY[role];
  return {
    expiresAt: new Date(now.getTime() + policy.idleMs),
    absoluteExpiresAt: new Date(now.getTime() + policy.absoluteMs),
  };
}

export function shouldExtend(lastUsedAt: Date, now: Date = new Date()): boolean {
  return now.getTime() - lastUsedAt.getTime() >= SESSION_TOUCH_INTERVAL_MS;
}

export const SESSION_COOKIE_DEV = "lc_session";
/** En HTTPS se usa el prefijo __Host- (exige Secure, Path=/ y sin Domain). */
export const SESSION_COOKIE_SECURE = "__Host-lc_session";

export function sessionCookieName(secure: boolean): string {
  return secure ? SESSION_COOKIE_SECURE : SESSION_COOKIE_DEV;
}
