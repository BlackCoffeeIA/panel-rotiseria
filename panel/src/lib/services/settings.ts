import "server-only";
import type { OpeningHour } from "@/lib/business-hours";
import { notificationsServerEnabled } from "@/lib/config";
import { withTransaction } from "@/lib/db/pool";
import { Errors, isUniqueViolation } from "@/lib/errors";
import { ORDER_NOTICES, isOrderNoticeCode } from "@/lib/message-templates";
import { insertAudit } from "@/lib/repositories/audit";
import { deleteImageFile } from "@/lib/uploads";
import {
  getBusinessSettings,
  insertDeliveryZone,
  listBusinessHours,
  listDeliveryZones,
  listMessageTemplates,
  listPaymentMethods,
  lockBusinessSettings,
  lockDeliveryZone,
  lockMessageTemplate,
  lockPaymentMethods,
  replaceBusinessHours,
  setLogoFile,
  setPaymentMethodEnabled,
  updateBusinessSettings,
  updateDeliveryMode,
  updateDeliveryZone,
  updateMessageTemplate,
  updateTransferDetails,
  type BusinessHour,
  type BusinessSettings,
  type BusinessSettingsInput,
  type DeliveryModeInput,
  type DeliveryZone,
  type DeliveryZoneInput,
  type MessageTemplate,
  type PaymentMethod,
  type TransferDetails,
} from "@/lib/repositories/settings";
import { OFFERED_PAYMENT_CODES } from "@/lib/payments";

export interface SettingsSnapshot {
  business: BusinessSettings;
  hours: BusinessHour[];
  paymentMethods: PaymentMethod[];
  zones: DeliveryZone[];
  notices: MessageTemplate[];
  /** Interruptor general del servidor (WHATSAPP_NOTIFICATIONS_ENABLED): apagado, no sale ningún aviso. */
  noticesServerEnabled: boolean;
}

/** Todo lo editable en Configuración (menos WhatsApp, IA y usuarios, que tienen sus propios endpoints). */
export async function getSettingsSnapshot(): Promise<SettingsSnapshot> {
  const [business, hours, paymentMethods, zones, notices] = await Promise.all([
    getBusinessSettings(),
    listBusinessHours(),
    listPaymentMethods(),
    listDeliveryZones(),
    listMessageTemplates(ORDER_NOTICES.map((notice) => notice.code)),
  ]);
  if (!business) throw Errors.notFound("Falta la configuración del negocio.");
  return { business, hours, paymentMethods: paymentMethods.filter((m) => OFFERED_PAYMENT_CODES.includes(m.code)), zones, notices, noticesServerEnabled: notificationsServerEnabled() };
}

/** Sin versión o con una versión vieja: otra persona guardó antes (409). */
function assertVersion(expected: number | null, current: number) {
  if (expected === null || expected !== current) throw Errors.versionConflict(current);
}

export async function saveBusinessSettings(input: BusinessSettingsInput & { version: number | null }, actorId: number): Promise<number> {
  const { version, ...data } = input;
  return withTransaction(async (client) => {
    const locked = await lockBusinessSettings(client);
    if (!locked) throw Errors.notFound("Falta la configuración del negocio.");
    assertVersion(version, locked.version);
    const before = await getBusinessSettings(client);
    const newVersion = await updateBusinessSettings(data, client);
    await insertAudit(
      {
        actorUserId: actorId,
        action: "settings.business.update",
        entityType: "business_settings",
        entityId: 1,
        before: before && Object.fromEntries(Object.keys(data).map((key) => [key, before[key as keyof BusinessSettingsInput]])),
        after: data,
      },
      client,
    );
    return newVersion;
  });
}

/** Interruptor general de zonas (misma `version` que los datos del negocio). */
export async function saveDeliveryMode(input: DeliveryModeInput & { version: number | null }, actorId: number): Promise<number> {
  const { version, ...data } = input;
  return withTransaction(async (client) => {
    const locked = await lockBusinessSettings(client);
    if (!locked) throw Errors.notFound("Falta la configuración del negocio.");
    assertVersion(version, locked.version);
    const before = await getBusinessSettings(client);
    const newVersion = await updateDeliveryMode(data, client);
    await insertAudit(
      {
        actorUserId: actorId,
        action: "settings.delivery_mode.update",
        entityType: "business_settings",
        entityId: 1,
        before: before && { deliveryZonesEnabled: before.deliveryZonesEnabled },
        after: data,
      },
      client,
    );
    return newVersion;
  });
}

/** Datos para transferir (misma `version` que los datos del negocio). */
export async function saveTransferDetails(input: TransferDetails & { version: number | null }, actorId: number): Promise<number> {
  const { version, ...data } = input;
  return withTransaction(async (client) => {
    const locked = await lockBusinessSettings(client);
    if (!locked) throw Errors.notFound("Falta la configuración del negocio.");
    assertVersion(version, locked.version);
    const before = await getBusinessSettings(client);
    const newVersion = await updateTransferDetails(data, client);
    await insertAudit(
      { actorUserId: actorId, action: "settings.transfer.update", entityType: "business_settings", entityId: 1, before: before?.transfer ?? null, after: data },
      client,
    );
    return newVersion;
  });
}

export async function saveBusinessHours(input: { hours: OpeningHour[]; version: number | null }, actorId: number): Promise<number> {
  return withTransaction(async (client) => {
    const locked = await lockBusinessSettings(client);
    if (!locked) throw Errors.notFound("Falta la configuración del negocio.");
    assertVersion(input.version, locked.hoursVersion);
    const before = await listBusinessHours(client);
    const newVersion = await replaceBusinessHours(input.hours, client);
    await insertAudit({ actorUserId: actorId, action: "settings.hours.update", entityType: "business_hours", entityId: 1, before, after: input.hours }, client);
    return newVersion;
  });
}

export async function savePaymentMethod(code: string, isEnabled: boolean, actorId: number): Promise<void> {
  await withTransaction(async (client) => {
    const methods = await lockPaymentMethods(client);
    const method = methods.find((m) => m.code === code);
    if (!method || !OFFERED_PAYMENT_CODES.includes(code)) throw Errors.notFound("El medio de pago no existe.");
    if (!isEnabled && !methods.some((m) => m.code !== code && m.isEnabled)) {
      throw Errors.validation({ isEnabled: "Dejá habilitado al menos un medio de pago." });
    }
    if (method.isEnabled === isEnabled) return;
    await setPaymentMethodEnabled(code, isEnabled, client);
    await insertAudit({ actorUserId: actorId, action: "settings.payment_method.update", entityType: "payment_method", entityId: code, before: { isEnabled: method.isEnabled }, after: { isEnabled } }, client);
  });
}

function zoneDuplicate(error: unknown): never {
  if (isUniqueViolation(error)) throw Errors.duplicate("Ya existe una zona con ese nombre.", "name");
  throw error;
}

export async function createDeliveryZone(zone: DeliveryZoneInput, actorId: number): Promise<number> {
  const input = { name: zone.name, feeCents: zone.feeCents, estimatedMinutes: zone.estimatedMinutes, isActive: zone.isActive };
  try {
    return await withTransaction(async (client) => {
      const id = await insertDeliveryZone(input, client);
      await insertAudit({ actorUserId: actorId, action: "settings.zone.create", entityType: "delivery_zone", entityId: id, after: input }, client);
      return id;
    });
  } catch (error) {
    zoneDuplicate(error);
  }
}

export async function saveDeliveryZone(id: number, input: DeliveryZoneInput & { version: number | null }, actorId: number): Promise<number> {
  const { version, ...data } = input;
  try {
    return await withTransaction(async (client) => {
      const current = await lockDeliveryZone(id, client);
      if (!current) throw Errors.notFound("La zona no existe.");
      assertVersion(version, current.version);
      const newVersion = await updateDeliveryZone(id, data, client);
      const before = { name: current.name, feeCents: current.feeCents, estimatedMinutes: current.estimatedMinutes, isActive: current.isActive };
      await insertAudit({ actorUserId: actorId, action: "settings.zone.update", entityType: "delivery_zone", entityId: id, before, after: data }, client);
      return newVersion;
    });
  } catch (error) {
    zoneDuplicate(error);
  }
}

export async function saveNoticeTemplate(code: string, input: { body: string; isEnabled: boolean; version: number | null }, actorId: number): Promise<number> {
  if (!isOrderNoticeCode(code)) throw Errors.notFound("El aviso no existe.");
  const { version, ...data } = input;
  return withTransaction(async (client) => {
    const current = await lockMessageTemplate(code, client);
    if (!current) throw Errors.notFound("El aviso no existe.");
    assertVersion(version, current.version);
    const newVersion = await updateMessageTemplate(code, data, client);
    await insertAudit(
      { actorUserId: actorId, action: "settings.notice.update", entityType: "message_template", entityId: code, before: { body: current.body, isEnabled: current.isEnabled }, after: data },
      client,
    );
    return newVersion;
  });
}

/**
 * Logo del negocio (Configuración → Información del negocio). `null` vuelve al logo genérico. El archivo anterior se
 * borra recién después de confirmar el cambio; si falla el borrado queda huérfano pero nunca se pierde el logo vigente.
 */
export async function setBusinessLogo(logoFile: string | null, actorId: number): Promise<void> {
  const previous = await withTransaction(async (client) => {
    const old = await setLogoFile(logoFile, client);
    await insertAudit({ actorUserId: actorId, action: "settings.logo.update", entityType: "business_settings", entityId: 1, before: { logoFile: old }, after: { logoFile } }, client);
    return old;
  });
  if (previous && previous !== logoFile) await deleteImageFile("branding", previous).catch(() => undefined);
}
