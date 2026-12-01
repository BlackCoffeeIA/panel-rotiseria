import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isSecureDeployment } from "@/lib/config";
import { assertSchemaVersion } from "@/lib/db/schema";
import { can, type Permission } from "@/lib/auth/permissions";
import { sessionCookieName } from "@/lib/auth/session-policy";
import { CHANGE_PASSWORD_PATH, homePathFor } from "@/lib/navigation";
import { validateSessionToken } from "@/lib/services/auth";
import type { SessionRecord } from "@/lib/repositories/sessions";

export function getSessionCookieName(): string {
  return sessionCookieName(isSecureDeployment());
}

export function sessionCookieOptions(expires: Date) {
  return {
    httpOnly: true,
    secure: isSecureDeployment(),
    sameSite: "lax" as const,
    path: "/",
    expires,
  };
}

/** Sesión de la petición actual (memorizada por render). */
export const getCurrentSession = cache(async (): Promise<SessionRecord | null> => {
  // Leer la cookie primero marca la ruta como dinámica (nunca se prerenderiza con datos de sesión).
  const token = (await cookies()).get(getSessionCookieName())?.value;
  await assertSchemaVersion();
  return validateSessionToken(token);
});

/** Para páginas: exige sesión o redirige al login. Con contraseña provisoria, primero hay que cambiarla. */
export async function requireSession(): Promise<SessionRecord> {
  const session = await requireSessionAllowingPendingPassword();
  if (session.user.mustChangePassword) redirect(CHANGE_PASSWORD_PATH);
  return session;
}

/** Solo para la pantalla de cambio de contraseña: acepta sesiones con contraseña provisoria. */
export async function requireSessionAllowingPendingPassword(): Promise<SessionRecord> {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  return session;
}

/**
 * Para páginas: exige un permiso. Si el rol no lo tiene, vuelve a su pantalla inicial.
 * Cada página lo llama por su cuenta: el layout no alcanza para proteger rutas.
 */
export async function requirePagePermission(permission: Permission): Promise<SessionRecord> {
  const session = await requireSession();
  if (!can(session.user.role, permission)) redirect(homePathFor(session.user.role));
  return session;
}
