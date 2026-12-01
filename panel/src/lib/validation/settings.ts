import { hoursProblem, type OpeningHour } from "@/lib/business-hours";
import { templateProblem } from "@/lib/message-templates";
import { TRANSFER_ALIAS_PATTERN, TRANSFER_CBU_PATTERN } from "@/lib/payments";
import type { BusinessSettingsInput, DeliveryModeInput, DeliveryZoneInput, TransferDetails } from "@/lib/repositories/settings";
import { FieldValidator } from "@/lib/validation/fields";

type Versioned<T> = T & { version: number | null };

/** PUT /api/settings/business: datos del negocio + reglas de pedidos (PUT completo con `version`). */
export function parseBusinessSettingsInput(body: unknown): Versioned<BusinessSettingsInput> {
  const v = FieldValidator.from(body);
  const input = {
    businessName: v.string("businessName", { label: "El nombre del negocio", max: 120 }),
    address: v.string("address", { label: "La dirección", max: 200, optional: true }),
    phone: v.string("phone", { label: "El teléfono", max: 40, optional: true }),
    description: v.string("description", { label: "La descripción", max: 500, optional: true }),
    minOrderCents: v.cents("minOrderCents", "El pedido mínimo"),
    prepTimeMinutes: v.integer("prepTimeMinutes", "El tiempo de preparación", { min: 1, max: 240 }),
    deliveryTimeMinutes: v.integer("deliveryTimeMinutes", "El tiempo de delivery", { min: 1, max: 240 }),
    pickupEnabled: v.boolean("pickupEnabled", true),
    deliveryEnabled: v.boolean("deliveryEnabled", true),
    version: v.id("version", "La versión", { optional: true }),
  };
  if (!input.pickupEnabled && !input.deliveryEnabled) v.fail("deliveryEnabled", "Dejá habilitado al menos retiro en local o delivery.");
  v.done();
  return input;
}

/** PUT /api/settings/delivery-mode: interruptor general de zonas (apagado = envío sin cargo). */
export function parseDeliveryModeInput(body: unknown): Versioned<DeliveryModeInput> {
  const v = FieldValidator.from(body);
  const input = {
    deliveryZonesEnabled: v.boolean("deliveryZonesEnabled", true),
    version: v.id("version", "La versión", { optional: true }),
  };
  v.done();
  return input;
}

/** PUT /api/settings/transfer: datos de la cuenta para transferir (comparte `version` con los datos del negocio). */
export function parseTransferDetailsInput(body: unknown): Versioned<TransferDetails> {
  const v = FieldValidator.from(body);
  const input = {
    alias: v.string("alias", { label: "El alias", max: 20, optional: true }),
    // Se aceptan espacios o guiones al pegar el CBU; se guardan solo los dígitos.
    cbu: v.string("cbu", { label: "El CBU / CVU", max: 40, optional: true }).replace(/[\s-]/g, ""),
    holder: v.string("holder", { label: "El titular", max: 80, optional: true }),
    bank: v.string("bank", { label: "El banco o billetera", max: 60, optional: true }),
    note: v.string("note", { label: "La nota", max: 200, optional: true }),
    version: v.id("version", "La versión", { optional: true }),
  };
  if (input.alias && !TRANSFER_ALIAS_PATTERN.test(input.alias)) v.fail("alias", "El alias tiene de 6 a 20 letras, números, puntos o guiones.");
  if (input.cbu && !TRANSFER_CBU_PATTERN.test(input.cbu)) v.fail("cbu", "El CBU / CVU tiene 22 números.");
  if ((input.alias || input.cbu) && !input.holder) v.fail("holder", "Escribí el nombre del titular de la cuenta.");
  v.done();
  return input;
}

/** PUT /api/settings/hours: todos los turnos de la semana. */
export function parseHoursInput(body: unknown): { hours: OpeningHour[]; version: number | null } {
  const v = FieldValidator.from(body);
  const raw = v.array("hours", { max: 21, label: "Turnos" });
  const hours = raw.map((item, index) => {
    const shift = v.nested(`hours.${index}`, item);
    const dayOfWeek = shift.integer("dayOfWeek", "El día", { min: 0, max: 6 });
    const opensAt = shift.string("opensAt", { label: "La apertura", max: 5 });
    const closesAt = shift.string("closesAt", { label: "El cierre", max: 5 });
    return { dayOfWeek, opensAt, closesAt, isActive: shift.boolean("isActive", true) };
  });
  const version = v.id("version", "La versión", { optional: true });
  if (!v.hasErrors) {
    const problem = hoursProblem(hours);
    if (problem) v.fail("hours", problem);
  }
  v.done();
  return { hours, version };
}

export function parseDeliveryZoneInput(body: unknown): Versioned<DeliveryZoneInput> {
  const v = FieldValidator.from(body);
  const input = {
    name: v.string("name", { label: "El nombre de la zona", max: 80 }),
    feeCents: v.cents("feeCents", "El costo de envío"),
    estimatedMinutes: v.integer("estimatedMinutes", "El tiempo estimado", { min: 1, max: 240 }),
    isActive: v.boolean("isActive", true),
    version: v.id("version", "La versión", { optional: true }),
  };
  v.done();
  return input;
}

export function parsePaymentMethodInput(body: unknown): { isEnabled: boolean } {
  const v = FieldValidator.from(body);
  if (typeof v.raw("isEnabled") !== "boolean") v.fail("isEnabled", "Valor inválido.");
  v.done();
  return { isEnabled: v.raw("isEnabled") as boolean };
}

export function parseTemplateInput(body: unknown): Versioned<{ body: string; isEnabled: boolean }> {
  const v = FieldValidator.from(body);
  const text = typeof v.raw("body") === "string" ? (v.raw("body") as string).trim() : "";
  const problem = templateProblem(text);
  if (problem) v.fail("body", problem);
  const input = { body: text, isEnabled: v.boolean("isEnabled", true), version: v.id("version", "La versión", { optional: true }) };
  v.done();
  return input;
}
