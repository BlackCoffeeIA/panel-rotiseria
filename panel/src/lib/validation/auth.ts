import { Errors } from "@/lib/errors";

export interface LoginInput {
  username: string;
  password: string;
}

/** Valida el cuerpo de POST /api/auth/login. Normaliza el usuario a minúsculas sin espacios. */
export function parseLoginInput(body: unknown): LoginInput {
  if (typeof body !== "object" || body === null) throw Errors.badRequest();
  const { username, password } = body as Record<string, unknown>;
  const fields: Record<string, string> = {};

  const normalizedUsername = typeof username === "string" ? username.trim().toLowerCase() : "";
  if (!normalizedUsername) fields.username = "Ingresá tu usuario.";
  else if (normalizedUsername.length > 64) fields.username = "Usuario demasiado largo.";

  if (typeof password !== "string" || password.length === 0) fields.password = "Ingresá tu contraseña.";
  else if (password.length > 256) fields.password = "Contraseña demasiado larga.";

  if (Object.keys(fields).length > 0) throw Errors.validation(fields);
  return { username: normalizedUsername, password: password as string };
}

export const USERNAME_PATTERN = /^[a-z0-9._-]{3,32}$/;
