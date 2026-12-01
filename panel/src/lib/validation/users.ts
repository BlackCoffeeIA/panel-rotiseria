import { validateNewPassword } from "@/lib/auth/password";
import { isRole, type Role } from "@/lib/auth/permissions";
import { USERNAME_PATTERN } from "@/lib/validation/auth";
import { FieldValidator } from "@/lib/validation/fields";

export interface CreateUserInput {
  username: string;
  displayName: string;
  role: Role;
  password: string;
}

export interface UpdateUserInput {
  displayName: string;
  role: Role;
  isActive: boolean;
  version: number | null;
}

function role(v: FieldValidator): Role {
  const value = v.raw("role");
  if (!isRole(value)) {
    v.fail("role", "Elegí un rol.");
    return "ATTENTION";
  }
  return value;
}

function password(v: FieldValidator, field = "password"): string {
  const value = v.raw(field);
  if (typeof value !== "string") {
    v.fail(field, "Ingresá una contraseña.");
    return "";
  }
  const problem = validateNewPassword(value);
  if (problem) v.fail(field, problem);
  return value;
}

/** POST /api/users. El usuario se normaliza a minúsculas. La contraseña nunca se guarda ni se loguea en claro. */
export function parseCreateUserInput(body: unknown): CreateUserInput {
  const v = FieldValidator.from(body);
  const raw = v.raw("username");
  const username = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!USERNAME_PATTERN.test(username)) v.fail("username", "Usuario: 3 a 32 caracteres, minúsculas, números, punto, guion o guion bajo.");
  const input = { username, displayName: v.string("displayName", { label: "El nombre", max: 80 }), role: role(v), password: password(v) };
  v.done();
  return input;
}

/** PUT /api/users/[id] (PUT completo con `version`). */
export function parseUpdateUserInput(body: unknown): UpdateUserInput {
  const v = FieldValidator.from(body);
  const input = {
    displayName: v.string("displayName", { label: "El nombre", max: 80 }),
    role: role(v),
    isActive: v.boolean("isActive", true),
    version: v.id("version", "La versión", { optional: true }),
  };
  v.done();
  return input;
}

/** POST /api/users/[id]/password. */
export function parsePasswordInput(body: unknown): { password: string } {
  const v = FieldValidator.from(body);
  const input = { password: password(v) };
  v.done();
  return input;
}

/** POST /api/auth/password: cambio de la propia contraseña. */
export function parseChangePasswordInput(body: unknown): { currentPassword: string; newPassword: string } {
  const v = FieldValidator.from(body);
  const current = v.raw("currentPassword");
  if (typeof current !== "string" || current.length === 0) v.fail("currentPassword", "Ingresá tu contraseña actual.");
  else if (current.length > 256) v.fail("currentPassword", "Contraseña demasiado larga.");
  const input = { currentPassword: typeof current === "string" ? current : "", newPassword: password(v, "newPassword") };
  v.done();
  return input;
}
