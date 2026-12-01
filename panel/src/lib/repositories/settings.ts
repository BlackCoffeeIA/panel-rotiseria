import "server-only";
import { query, type Queryable } from "@/lib/db/pool";

export interface BusinessSettings {
  businessName: string;
  address: string;
  phone: string;
  description: string;
  minOrderCents: number;
  prepTimeMinutes: number;
  deliveryTimeMinutes: number;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  manualConfirmation: boolean;
  /** Interruptor general de zonas. Apagado: el delivery no pide zona y el envío es sin cargo. */
  deliveryZonesEnabled: boolean;
  /** Cuenta para cobrar por transferencia (la IA la manda al confirmar un pedido con transferencia). */
  transfer: TransferDetails;
  /** Logo subido (volumen de uploads, carpeta branding/) o null para el logo genérico. */
  logoFile: string | null;
  /** Control de edición concurrente de los datos del negocio y las reglas de pedidos (misma fila). */
  version: number;
  /** Control de edición concurrente de los horarios (se guardan como un bloque semanal). */
  hoursVersion: number;
}

/** Lo que se edita desde Configuración (datos del negocio + reglas de pedidos). */
export type BusinessSettingsInput = Pick<
  BusinessSettings,
  "businessName" | "address" | "phone" | "description" | "minOrderCents" | "prepTimeMinutes" | "deliveryTimeMinutes" | "pickupEnabled" | "deliveryEnabled"
>;

/** Interruptor de zonas (tarjeta de zonas). Comparte `version` con los datos del negocio (misma fila). */
export type DeliveryModeInput = Pick<BusinessSettings, "deliveryZonesEnabled">;

/** Datos para transferir. Vacíos = no cargados. */
export interface TransferDetails {
  alias: string;
  cbu: string;
  holder: string;
  bank: string;
  note: string;
}

export interface BusinessHour {
  dayOfWeek: number;
  opensAt: string;
  closesAt: string;
  isActive: boolean;
}

export interface DeliveryZone {
  id: number;
  name: string;
  feeCents: number;
  estimatedMinutes: number;
  isActive: boolean;
  version: number;
}

export type DeliveryZoneInput = Pick<DeliveryZone, "name" | "feeCents" | "estimatedMinutes" | "isActive">;

export interface PaymentMethod {
  code: string;
  name: string;
  isEnabled: boolean;
}

export interface MessageTemplate {
  code: string;
  description: string;
  body: string;
  isEnabled: boolean;
  version: number;
}

// ---------- Datos del negocio y reglas de pedidos ----------

export async function getBusinessSettings(db?: Queryable): Promise<BusinessSettings | null> {
  const result = await query<{
    business_name: string;
    address: string;
    phone: string;
    description: string;
    min_order_cents: string;
    prep_time_minutes: number;
    delivery_time_minutes: number;
    pickup_enabled: boolean;
    delivery_enabled: boolean;
    manual_confirmation: boolean;
    delivery_zones_enabled: boolean;
    transfer_alias: string;
    transfer_cbu: string;
    transfer_holder: string;
    transfer_bank: string;
    transfer_note: string;
    logo_file: string | null;
    version: number;
    hours_version: number;
  }>(
    `SELECT business_name, address, phone, description, min_order_cents, prep_time_minutes, delivery_time_minutes,
            pickup_enabled, delivery_enabled, manual_confirmation, delivery_zones_enabled,
            transfer_alias, transfer_cbu, transfer_holder, transfer_bank, transfer_note, logo_file, version, hours_version
       FROM business_settings WHERE id = 1`,
    [],
    db,
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    businessName: row.business_name,
    address: row.address,
    phone: row.phone,
    description: row.description,
    minOrderCents: Number(row.min_order_cents),
    prepTimeMinutes: row.prep_time_minutes,
    deliveryTimeMinutes: row.delivery_time_minutes,
    pickupEnabled: row.pickup_enabled,
    deliveryEnabled: row.delivery_enabled,
    manualConfirmation: row.manual_confirmation,
    deliveryZonesEnabled: row.delivery_zones_enabled,
    transfer: { alias: row.transfer_alias, cbu: row.transfer_cbu, holder: row.transfer_holder, bank: row.transfer_bank, note: row.transfer_note },
    logoFile: row.logo_file,
    version: row.version,
    hoursVersion: row.hours_version,
  };
}

/** Marca del negocio (nombre y logo). Pública: la usa también la pantalla de login. */
export async function getBranding(db?: Queryable): Promise<{ businessName: string; logoFile: string | null }> {
  const result = await query<{ business_name: string; logo_file: string | null }>("SELECT business_name, logo_file FROM business_settings WHERE id = 1", [], db);
  const row = result.rows[0];
  return { businessName: row?.business_name ?? "", logoFile: row?.logo_file ?? null };
}

/**
 * Cambia el logo y devuelve el anterior (para borrar su archivo después de confirmar). No toca `version`: el logo se
 * sube aparte y no debe invalidar una edición en curso de los datos del negocio.
 */
export async function setLogoFile(logoFile: string | null, db: Queryable): Promise<string | null> {
  const result = await query<{ previous: string | null }>(
    `UPDATE business_settings s SET logo_file = $1
       FROM (SELECT logo_file AS previous FROM business_settings WHERE id = 1 FOR UPDATE) old
      WHERE s.id = 1 RETURNING old.previous`,
    [logoFile],
    db,
  );
  return result.rows[0]?.previous ?? null;
}

/** Bloquea la fila de configuración y devuelve sus versiones (para controlar ediciones concurrentes). */
export async function lockBusinessSettings(db: Queryable): Promise<{ version: number; hoursVersion: number } | null> {
  const result = await query<{ version: number; hours_version: number }>("SELECT version, hours_version FROM business_settings WHERE id = 1 FOR UPDATE", [], db);
  const row = result.rows[0];
  return row ? { version: row.version, hoursVersion: row.hours_version } : null;
}

export async function updateBusinessSettings(input: BusinessSettingsInput, db: Queryable): Promise<number> {
  const result = await query<{ version: number }>(
    `UPDATE business_settings
        SET business_name = $1, address = $2, phone = $3, description = $4, min_order_cents = $5,
            prep_time_minutes = $6, delivery_time_minutes = $7, pickup_enabled = $8, delivery_enabled = $9,
            version = version + 1
      WHERE id = 1 RETURNING version`,
    [
      input.businessName,
      input.address,
      input.phone,
      input.description,
      input.minOrderCents,
      input.prepTimeMinutes,
      input.deliveryTimeMinutes,
      input.pickupEnabled,
      input.deliveryEnabled,
    ],
    db,
  );
  return result.rows[0]!.version;
}

export async function updateTransferDetails(input: TransferDetails, db: Queryable): Promise<number> {
  const result = await query<{ version: number }>(
    `UPDATE business_settings
        SET transfer_alias = $1, transfer_cbu = $2, transfer_holder = $3, transfer_bank = $4, transfer_note = $5, version = version + 1
      WHERE id = 1 RETURNING version`,
    [input.alias, input.cbu, input.holder, input.bank, input.note],
    db,
  );
  return result.rows[0]!.version;
}

export async function updateDeliveryMode(input: DeliveryModeInput, db: Queryable): Promise<number> {
  const result = await query<{ version: number }>(
    "UPDATE business_settings SET delivery_zones_enabled = $1, version = version + 1 WHERE id = 1 RETURNING version",
    [input.deliveryZonesEnabled],
    db,
  );
  return result.rows[0]!.version;
}

// ---------- Horarios ----------

export async function listBusinessHours(db?: Queryable): Promise<BusinessHour[]> {
  const result = await query<{ day_of_week: number; opens_at: string; closes_at: string; is_active: boolean }>(
    `SELECT day_of_week, to_char(opens_at, 'HH24:MI') AS opens_at, to_char(closes_at, 'HH24:MI') AS closes_at, is_active
       FROM business_hours ORDER BY (day_of_week + 6) % 7, opens_at`,
    [],
    db,
  );
  return result.rows.map((row) => ({
    dayOfWeek: row.day_of_week,
    opensAt: row.opens_at,
    closesAt: row.closes_at,
    isActive: row.is_active,
  }));
}

/** Reemplaza todos los turnos de la semana. Llamar dentro de una transacción con la fila de configuración bloqueada. */
export async function replaceBusinessHours(hours: BusinessHour[], db: Queryable): Promise<number> {
  await query("DELETE FROM business_hours", [], db);
  for (const hour of hours) {
    await query("INSERT INTO business_hours (day_of_week, opens_at, closes_at, is_active) VALUES ($1, $2::time, $3::time, $4)", [
      hour.dayOfWeek,
      hour.opensAt,
      hour.closesAt,
      hour.isActive,
    ], db);
  }
  const result = await query<{ hours_version: number }>("UPDATE business_settings SET hours_version = hours_version + 1 WHERE id = 1 RETURNING hours_version", [], db);
  return result.rows[0]!.hours_version;
}

// ---------- Zonas de delivery ----------

interface ZoneRow {
  id: string;
  name: string;
  fee_cents: string;
  estimated_minutes: number;
  is_active: boolean;
  version: number;
}

const toZone = (row: ZoneRow): DeliveryZone => ({
  id: Number(row.id),
  name: row.name,
  feeCents: Number(row.fee_cents),
  estimatedMinutes: row.estimated_minutes,
  isActive: row.is_active,
  version: row.version,
});

export async function listDeliveryZones(db?: Queryable): Promise<DeliveryZone[]> {
  const result = await query<ZoneRow>("SELECT id, name, fee_cents, estimated_minutes, is_active, version FROM delivery_zones ORDER BY sort_order, name", [], db);
  return result.rows.map(toZone);
}

export async function insertDeliveryZone(input: DeliveryZoneInput, db: Queryable): Promise<number> {
  const result = await query<{ id: string }>(
    `INSERT INTO delivery_zones (name, fee_cents, estimated_minutes, is_active, sort_order)
     VALUES ($1, $2, $3, $4, (SELECT coalesce(max(sort_order), 0) + 1 FROM delivery_zones)) RETURNING id`,
    [input.name, input.feeCents, input.estimatedMinutes, input.isActive],
    db,
  );
  return Number(result.rows[0]!.id);
}

export async function lockDeliveryZone(id: number, db: Queryable): Promise<DeliveryZone | null> {
  const result = await query<ZoneRow>("SELECT id, name, fee_cents, estimated_minutes, is_active, version FROM delivery_zones WHERE id = $1 FOR UPDATE", [id], db);
  return result.rows[0] ? toZone(result.rows[0]) : null;
}

export async function updateDeliveryZone(id: number, input: DeliveryZoneInput, db: Queryable): Promise<number> {
  const result = await query<{ version: number }>(
    `UPDATE delivery_zones SET name = $2, fee_cents = $3, estimated_minutes = $4, is_active = $5, version = version + 1
      WHERE id = $1 RETURNING version`,
    [id, input.name, input.feeCents, input.estimatedMinutes, input.isActive],
    db,
  );
  return result.rows[0]!.version;
}

// ---------- Medios de pago ----------

export async function listPaymentMethods(db?: Queryable): Promise<PaymentMethod[]> {
  const result = await query<{ code: string; name: string; is_enabled: boolean }>(
    "SELECT code, name, is_enabled FROM payment_methods ORDER BY sort_order",
    [],
    db,
  );
  return result.rows.map((row) => ({ code: row.code, name: row.name, isEnabled: row.is_enabled }));
}

/** Bloquea los medios de pago (para validar que quede al menos uno habilitado). */
export async function lockPaymentMethods(db: Queryable): Promise<PaymentMethod[]> {
  const result = await query<{ code: string; name: string; is_enabled: boolean }>(
    "SELECT code, name, is_enabled FROM payment_methods ORDER BY sort_order FOR UPDATE",
    [],
    db,
  );
  return result.rows.map((row) => ({ code: row.code, name: row.name, isEnabled: row.is_enabled }));
}

export async function setPaymentMethodEnabled(code: string, isEnabled: boolean, db: Queryable): Promise<void> {
  await query("UPDATE payment_methods SET is_enabled = $2 WHERE code = $1", [code, isEnabled], db);
}

// ---------- Plantillas de avisos ----------

export async function listMessageTemplates(codes: readonly string[], db?: Queryable): Promise<MessageTemplate[]> {
  const result = await query<{ code: string; description: string; body: string; is_enabled: boolean; version: number }>(
    "SELECT code, description, body, is_enabled, version FROM message_templates WHERE code = ANY($1::text[])",
    [codes],
    db,
  );
  const rows = result.rows.map((row) => ({ code: row.code, description: row.description, body: row.body, isEnabled: row.is_enabled, version: row.version }));
  return codes.flatMap((code) => rows.filter((row) => row.code === code));
}

export async function lockMessageTemplate(code: string, db: Queryable): Promise<MessageTemplate | null> {
  const result = await query<{ code: string; description: string; body: string; is_enabled: boolean; version: number }>(
    "SELECT code, description, body, is_enabled, version FROM message_templates WHERE code = $1 FOR UPDATE",
    [code],
    db,
  );
  const row = result.rows[0];
  return row ? { code: row.code, description: row.description, body: row.body, isEnabled: row.is_enabled, version: row.version } : null;
}

export async function updateMessageTemplate(code: string, input: { body: string; isEnabled: boolean }, db: Queryable): Promise<number> {
  const result = await query<{ version: number }>(
    "UPDATE message_templates SET body = $2, is_enabled = $3, version = version + 1 WHERE code = $1 RETURNING version",
    [code, input.body, input.isEnabled],
    db,
  );
  return result.rows[0]!.version;
}
