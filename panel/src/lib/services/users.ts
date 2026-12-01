import "server-only";
import { hashPassword } from "@/lib/auth/password";
import { withTransaction } from "@/lib/db/pool";
import { Errors, isUniqueViolation } from "@/lib/errors";
import { insertAudit } from "@/lib/repositories/audit";
import { deleteOtherSessionsForUser, deleteSessionsForUser } from "@/lib/repositories/sessions";
import {
  insertUser,
  listUsers,
  lockActiveAdminIds,
  lockUser,
  markUserDeleted,
  setUserPassword,
  updateUserRow,
  type UserListItem,
} from "@/lib/repositories/users";
import type { CreateUserInput, UpdateUserInput } from "@/lib/validation/users";

/** Quién hace el cambio (sesión actual). */
export interface Actor {
  userId: number;
  sessionId: string;
}

export function getUsers(): Promise<UserListItem[]> {
  return listUsers();
}

/** La contraseña que elige el ADMIN es provisoria: la persona elige una propia al entrar por primera vez. */
export async function createUser(input: CreateUserInput, actor: Actor): Promise<number> {
  const passwordHash = await hashPassword(input.password);
  try {
    return await withTransaction(async (client) => {
      const id = await insertUser({ username: input.username, displayName: input.displayName, role: input.role, passwordHash, mustChangePassword: true }, client);
      // La contraseña nunca va a la auditoría.
      await insertAudit({ actorUserId: actor.userId, action: "user.create", entityType: "user", entityId: id, after: { username: input.username, displayName: input.displayName, role: input.role } }, client);
      return id;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw Errors.duplicate("Ya existe un usuario con ese nombre de usuario.", "username");
    throw error;
  }
}

/**
 * Nombre, rol y estado. Reglas: nadie se cambia el rol ni se desactiva a sí mismo, siempre queda al menos un
 * administrador activo y al desactivar a alguien se cierran sus sesiones. El rol nuevo rige en la próxima petición
 * (la sesión lee el rol del usuario en cada validación).
 */
export async function updateUser(id: number, input: UpdateUserInput, actor: Actor): Promise<number> {
  const { version, ...data } = input;
  return withTransaction(async (client) => {
    const activeAdmins = await lockActiveAdminIds(client);
    const current = await lockUser(id, client);
    if (!current) throw Errors.notFound("El usuario no existe.");
    if (version === null || version !== current.version) throw Errors.versionConflict(current.version);
    if (id === actor.userId && data.role !== current.role) throw Errors.validation({ role: "No podés cambiar tu propio rol." });
    if (id === actor.userId && !data.isActive) throw Errors.validation({ isActive: "No podés desactivar tu propio usuario." });
    const losesAdmin = activeAdmins.includes(id) && (data.role !== "ADMIN" || !data.isActive);
    if (losesAdmin && activeAdmins.length <= 1) throw Errors.validation({ role: "Tiene que quedar al menos un administrador activo." });

    const newVersion = await updateUserRow(id, data, client);
    if (current.isActive && !data.isActive) await deleteSessionsForUser(id, client);
    await insertAudit(
      {
        actorUserId: actor.userId,
        action: "user.update",
        entityType: "user",
        entityId: id,
        before: { displayName: current.displayName, role: current.role, isActive: current.isActive },
        after: data,
      },
      client,
    );
    return newVersion;
  });
}

/**
 * Borra un usuario (baja lógica): deja de figurar y no puede entrar más; la auditoría y el historial
 * conservan su nombre. Nadie se borra a sí mismo y siempre queda al menos un administrador activo.
 */
export async function deleteUser(id: number, version: number | null, actor: Actor): Promise<void> {
  await withTransaction(async (client) => {
    const activeAdmins = await lockActiveAdminIds(client);
    const current = await lockUser(id, client);
    if (!current) throw Errors.notFound("El usuario no existe.");
    if (version !== null && version !== current.version) throw Errors.versionConflict(current.version);
    if (id === actor.userId) throw Errors.badRequest("No podés borrar tu propio usuario.");
    if (activeAdmins.includes(id) && activeAdmins.length <= 1) throw Errors.badRequest("Tiene que quedar al menos un administrador activo.");

    await markUserDeleted(id, client);
    await deleteSessionsForUser(id, client);
    await insertAudit(
      {
        actorUserId: actor.userId,
        action: "user.delete",
        entityType: "user",
        entityId: id,
        before: { username: current.username, displayName: current.displayName, role: current.role, isActive: current.isActive },
      },
      client,
    );
  });
}

/**
 * Contraseña nueva elegida por un administrador. Cierra las sesiones del usuario (las propias, menos la actual).
 * Para otra persona es provisoria (la cambia al entrar, así el ADMIN no conoce las contraseñas de su equipo);
 * la propia no.
 */
export async function resetUserPassword(id: number, password: string, actor: Actor): Promise<void> {
  const passwordHash = await hashPassword(password);
  await withTransaction(async (client) => {
    const current = await lockUser(id, client);
    if (!current) throw Errors.notFound("El usuario no existe.");
    await setUserPassword(id, passwordHash, id !== actor.userId, client);
    if (id === actor.userId) await deleteOtherSessionsForUser(id, actor.sessionId, client);
    else await deleteSessionsForUser(id, client);
    await insertAudit({ actorUserId: actor.userId, action: "user.password_reset", entityType: "user", entityId: id }, client);
  });
}
