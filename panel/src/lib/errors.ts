/**
 * Error de dominio con código estable, estado HTTP y mensaje apto para mostrar al usuario.
 */
export class AppError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const Errors = {
  unauthenticated: () => new AppError("UNAUTHENTICATED", 401, "Tu sesión no es válida o venció. Iniciá sesión nuevamente."),
  forbidden: () => new AppError("FORBIDDEN", 403, "No tenés permiso para realizar esta acción."),
  passwordChangeRequired: () =>
    new AppError("PASSWORD_CHANGE_REQUIRED", 403, "Antes de seguir tenés que elegir una contraseña propia."),
  originMismatch: () => new AppError("ORIGIN_MISMATCH", 403, "Origen de la petición no permitido."),
  badRequest: (message = "La petición no es válida.") => new AppError("BAD_REQUEST", 400, message),
  validation: (fields: Record<string, string>) =>
    new AppError("VALIDATION_ERROR", 422, "Revisá los datos ingresados.", { fields }),
  invalidCredentials: () => new AppError("INVALID_CREDENTIALS", 401, "Usuario o contraseña incorrectos."),
  rateLimited: (retryAfterSeconds: number) =>
    new AppError("RATE_LIMITED", 429, "Demasiados intentos. Esperá unos minutos y volvé a intentar.", {
      retryAfterSeconds,
    }),
  schemaOutdated: (current: string | null, required: string) =>
    new AppError("SCHEMA_OUTDATED", 503, "La base de datos necesita migraciones pendientes.", { current, required }),
  dbUnavailable: () => new AppError("DB_UNAVAILABLE", 503, "La base de datos no está disponible. Reintentá en unos segundos."),
  notFound: (message = "No se encontró el recurso solicitado.") => new AppError("NOT_FOUND", 404, message),
  versionConflict: (currentVersion: number) =>
    new AppError("VERSION_CONFLICT", 409, "Otra persona modificó estos datos. Se recargó la versión actual.", {
      currentVersion,
    }),
  duplicate: (message: string, field?: string) =>
    new AppError("DUPLICATE", 409, message, field ? { fields: { [field]: message } } : undefined),
  unsupportedMedia: (message: string) => new AppError("UNSUPPORTED_MEDIA", 415, message),
  payloadTooLarge: (message: string) => new AppError("PAYLOAD_TOO_LARGE", 413, message),
};

/** Código SQLSTATE de violación de unicidad. */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const pgError = error as { code?: string; constraint?: string };
  return pgError?.code === "23505" && (!constraint || pgError.constraint === constraint);
}

/** Código SQLSTATE de violación de clave foránea. */
export function isForeignKeyViolation(error: unknown): boolean {
  return (error as { code?: string })?.code === "23503";
}

export function toErrorBody(error: AppError) {
  return {
    error: {
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    },
  };
}
