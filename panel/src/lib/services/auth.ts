import "server-only";
import { query, withTransaction } from "@/lib/db/pool";
import { Errors } from "@/lib/errors";
import { verifyDummyPassword, verifyPassword } from "@/lib/auth/password";
import { checkLoginRateLimit, clearUserFailures, registerLoginFailure } from "@/lib/auth/rate-limit";
import { sessionExpiries, shouldExtend, SESSION_POLICY } from "@/lib/auth/session-policy";
import { generateSessionToken, isWellFormedToken, sessionIdFromToken } from "@/lib/auth/tokens";
import type { LoginInput } from "@/lib/validation/auth";
import { hashPassword } from "@/lib/auth/password";
import { findUserByUsername, lockPasswordHash, setUserPassword, touchLastLogin } from "@/lib/repositories/users";
import { recordLoginAttempt } from "@/lib/repositories/login-attempts";
import {
  deleteExpiredSessions,
  deleteOtherSessionsForUser,
  deleteSession,
  extendSession,
  findValidSession,
  insertSession,
  type SessionRecord,
} from "@/lib/repositories/sessions";

export interface LoginContext {
  ip: string;
  userAgent: string | null;
}

export interface LoginResult {
  token: string;
  absoluteExpiresAt: Date;
  user: SessionRecord["user"];
}

/**
 * Login con rate limit, tiempo constante ante usuarios inexistentes,
 * sesión en servidor y auditoría. Lanza AppError ante cualquier rechazo.
 */
export async function login(input: LoginInput, context: LoginContext): Promise<LoginResult> {
  const limit = await checkLoginRateLimit(input.username, context.ip);
  if (limit.limited) {
    await recordLoginAttempt({ username: input.username, ip: context.ip, succeeded: false });
    throw Errors.rateLimited(limit.retryAfterSeconds);
  }

  const user = await findUserByUsername(input.username);
  const valid =
    user && user.isActive
      ? await verifyPassword(user.passwordHash, input.password)
      : await verifyDummyPassword(input.password);

  if (!user || !valid) {
    await recordLoginAttempt({ username: input.username, ip: context.ip, succeeded: false });
    await registerLoginFailure(input.username, context.ip);
    throw Errors.invalidCredentials();
  }

  const token = generateSessionToken();
  const { expiresAt, absoluteExpiresAt } = sessionExpiries(user.role);

  await withTransaction(async (client) => {
    await insertSession(
      {
        sessionId: sessionIdFromToken(token),
        userId: user.id,
        expiresAt,
        absoluteExpiresAt,
        userAgent: context.userAgent?.slice(0, 300) ?? null,
        ip: context.ip.slice(0, 64),
      },
      client,
    );
    await touchLastLogin(user.id, client);
    await recordLoginAttempt({ username: input.username, ip: context.ip, succeeded: true }, client);
    await query(
      `INSERT INTO audit_log (actor_user_id, actor_type, action, entity_type, entity_id)
       VALUES ($1, 'USER', 'auth.login', 'user', $2)`,
      [user.id, String(user.id)],
      client,
    );
  });

  await clearUserFailures(input.username);
  // Limpieza oportunista; un fallo aquí no afecta el login.
  deleteExpiredSessions().catch(() => undefined);

  return {
    token,
    absoluteExpiresAt,
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      mustChangePassword: user.mustChangePassword,
    },
  };
}

/**
 * Cambio de la propia contraseña (también la salida obligatoria de una contraseña provisoria). Exige la actual,
 * con el mismo límite de intentos que el login: una sesión robada no alcanza para adueñarse de la cuenta.
 * Cierra las demás sesiones del usuario y conserva la actual.
 */
export async function changeOwnPassword(
  session: SessionRecord,
  input: { currentPassword: string; newPassword: string },
  context: LoginContext,
): Promise<void> {
  const { username } = session.user;
  const limit = await checkLoginRateLimit(username, context.ip);
  if (limit.limited) throw Errors.rateLimited(limit.retryAfterSeconds);

  const newHash = await hashPassword(input.newPassword);
  const rejected = await withTransaction(async (client) => {
    const currentHash = await lockPasswordHash(session.user.id, client);
    if (!currentHash) throw Errors.unauthenticated();
    if (!(await verifyPassword(currentHash, input.currentPassword))) return "wrong-current";
    if (await verifyPassword(currentHash, input.newPassword)) return "same-password";

    await setUserPassword(session.user.id, newHash, false, client);
    await deleteOtherSessionsForUser(session.user.id, session.sessionId, client);
    await query(
      `INSERT INTO audit_log (actor_user_id, actor_type, action, entity_type, entity_id)
       VALUES ($1, 'USER', 'auth.password_change', 'user', $2)`,
      [session.user.id, String(session.user.id)],
      client,
    );
    return null;
  });

  if (rejected === "wrong-current") {
    await recordLoginAttempt({ username, ip: context.ip, succeeded: false });
    await registerLoginFailure(username, context.ip);
    throw Errors.validation({ currentPassword: "La contraseña actual no es correcta." });
  }
  if (rejected === "same-password") {
    throw Errors.validation({ newPassword: "Elegí una contraseña distinta de la actual." });
  }
  await clearUserFailures(username);
}

/** Resuelve el token de la cookie a una sesión vigente y extiende su vencimiento por inactividad. */
export async function validateSessionToken(token: string | undefined | null): Promise<SessionRecord | null> {
  if (!token || !isWellFormedToken(token)) return null;
  const session = await findValidSession(sessionIdFromToken(token));
  if (!session) return null;

  if (shouldExtend(session.lastUsedAt)) {
    const expiresAt = new Date(Date.now() + SESSION_POLICY[session.user.role].idleMs);
    await extendSession(session.sessionId, expiresAt);
  }
  return session;
}

export async function logout(token: string | undefined | null, actorUserId?: number): Promise<void> {
  if (!token || !isWellFormedToken(token)) return;
  await deleteSession(sessionIdFromToken(token));
  if (actorUserId) {
    await query(
      `INSERT INTO audit_log (actor_user_id, actor_type, action, entity_type, entity_id)
       VALUES ($1, 'USER', 'auth.logout', 'user', $2)`,
      [actorUserId, String(actorUserId)],
    );
  }
}
