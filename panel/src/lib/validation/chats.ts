import { Errors } from "@/lib/errors";
import { FieldValidator } from "@/lib/validation/fields";

export const MAX_MESSAGE_LENGTH = 4096;

export function parseSendMessageInput(body: unknown): { body: string } {
  const v = FieldValidator.from(body);
  const text = v.string("body", { label: "El mensaje", max: MAX_MESSAGE_LENGTH });
  v.done();
  return { body: text };
}

/** Header Idempotency-Key obligatorio: reintentar el mismo envío (doble clic, red) no crea dos mensajes. */
export function parseIdempotencyKey(value: string | null): string {
  const key = value?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) throw Errors.badRequest("Falta el header Idempotency-Key (8 a 100 caracteres).");
  return key;
}

export function parseConversationPatch(body: unknown): {
  customerId?: number | null;
  orderId?: number | null;
  mode?: "AI" | "HUMAN";
  needsHuman?: false;
} {
  const v = FieldValidator.from(body);
  const has = (field: string) => v.raw(field) !== undefined;
  const result: ReturnType<typeof parseConversationPatch> = {};
  if (has("customerId")) result.customerId = v.id("customerId", "El cliente", { optional: true });
  if (has("orderId")) result.orderId = v.id("orderId", "El pedido", { optional: true });
  if (has("mode")) {
    const mode = v.raw("mode");
    if (mode !== "AI" && mode !== "HUMAN") v.fail("mode", "Modo inválido (AI o HUMAN).");
    else result.mode = mode;
  }
  if (has("needsHuman")) {
    if (v.raw("needsHuman") !== false) v.fail("needsHuman", "Solo se puede marcar como atendida (false).");
    else result.needsHuman = false;
  }
  if (Object.keys(result).length === 0 && !v.hasErrors) v.fail("body", "No hay cambios.");
  v.done();
  return result;
}

export function parseRetryInput(body: unknown): { confirmUncertain: boolean } {
  const v = FieldValidator.from(body ?? {});
  const input = { confirmUncertain: v.boolean("confirmUncertain", false) };
  v.done();
  return input;
}

export function parseWhatsAppAction(body: unknown): { action: "LOGOUT" | "RECONNECT" } {
  const v = FieldValidator.from(body);
  const action = v.raw("action");
  if (action !== "LOGOUT" && action !== "RECONNECT") v.fail("action", "Acción inválida.");
  v.done();
  return { action: action as "LOGOUT" | "RECONNECT" };
}
