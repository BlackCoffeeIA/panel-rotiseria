import pino from "pino";

/**
 * Logger del bot. Regla: nunca registrar contenido de mensajes, teléfonos, QR, credenciales ni datos de sesión.
 * Se loguean ids internos, estados y códigos de error.
 */
export const log = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "test" ? "silent" : "info"),
  base: { service: "bot" },
  timestamp: pino.stdTimeFunctions.isoTime,
});

/** Logger para Baileys: silencioso (sus logs incluyen datos del protocolo y de contactos). */
export const baileysLogger = pino({ level: "silent" });

/** Mensaje de error seguro para guardar/loguear (recortado, sin trazas). */
export function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 300);
}
