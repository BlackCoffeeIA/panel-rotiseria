import "server-only";
import { BUSINESS_TIMEZONE } from "@/lib/config";
import { addDayRange } from "@/lib/db/day-range";
import { query, type Queryable } from "@/lib/db/pool";
import type { HistoryActorFilter, HistoryChangeFilter, HistoryStatusFilter } from "@/lib/orders/history";
import type { DeliveryType, OrderOrigin, OrderStatus, PaymentStatus } from "@/lib/orders/status";

// ───────────────────────────── Tipos ─────────────────────────────

export interface ComboComponent {
  name: string;
  variantName: string | null;
  quantity: number;
}

/** Ítem tal como lo ve cocina: sin precios. */
export interface KitchenItem {
  quantity: number;
  productName: string;
  variantName: string | null;
  extras: string[];
  comboComponents: ComboComponent[] | null;
}

export interface OrderItemDetail {
  id: number;
  productId: number;
  variantId: number | null;
  productType: "SIMPLE" | "COMBO";
  productName: string;
  variantName: string | null;
  quantity: number;
  unitPriceCents: number;
  extrasUnitCents: number;
  lineTotalCents: number;
  comboComponents: ComboComponent[] | null;
  extras: { extraId: number | null; name: string; priceCents: number }[];
}

export interface OrderListItem {
  id: number;
  number: number;
  status: OrderStatus;
  deliveryType: DeliveryType;
  paymentStatus: PaymentStatus;
  paymentMethod: string;
  paymentMethodName: string;
  customerId: number;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string | null;
  deliveryZoneName: string | null;
  kitchenNotes: string;
  totalCents: number;
  paidCents: number;
  version: number;
  createdAt: string;
  updatedAt: string;
  statusChangedAt: string;
  /** PANEL = cargado por una persona; WHATSAPP = armado por el bot y confirmado por el cliente en el chat. */
  source: "PANEL" | "WHATSAPP";
  items: { quantity: number; productName: string; variantName: string | null }[];
}

export interface OrderPayment {
  id: number;
  amountCents: number;
  paymentMethod: string;
  paymentMethodName: string;
  reference: string;
  recordedBy: string | null;
  createdAt: string;
}

export interface OrderHistoryEntry {
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  actorName: string | null;
  origin: OrderOrigin;
  reason: string | null;
  createdAt: string;
}

export interface OrderDetail extends Omit<OrderListItem, "items"> {
  subtotalCents: number;
  deliveryFeeCents: number;
  deliveryStreet: string | null;
  deliveryDetails: string;
  deliveryInstructions: string;
  deliveryZoneId: number | null;
  cancelReason: string | null;
  createdByName: string | null;
  items: OrderItemDetail[];
  payments: OrderPayment[];
  history: OrderHistoryEntry[];
}

/** Proyección del tablero de cocina. `contact` y `totalCents` solo para ADMIN/ATTENTION. */
export interface KitchenOrder {
  id: number;
  number: number;
  status: OrderStatus;
  deliveryType: DeliveryType;
  customerFirstName: string;
  kitchenNotes: string;
  version: number;
  createdAt: string;
  statusChangedAt: string;
  confirmedAt: string | null;
  preparingAt: string | null;
  readyAt: string | null;
  outForDeliveryAt: string | null;
  items: KitchenItem[];
  contact?: { customerName: string; phone: string; address: string | null; instructions: string; zoneName: string | null };
  totalCents?: number;
  paymentStatus?: PaymentStatus;
}

export interface OrderLockRow {
  id: number;
  number: number;
  status: OrderStatus;
  deliveryType: DeliveryType;
  version: number;
  customerId: number;
  totalCents: number;
  paidCents: number;
  paymentStatus: PaymentStatus;
}

// ─────────────────────────── Utilidades ───────────────────────────

const iso = (value: Date | string | null): string | null => (value === null ? null : new Date(value).toISOString());
const isoRequired = (value: Date | string): string => new Date(value).toISOString();

/** Escapa comodines de LIKE en texto del usuario. */
const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

/** Inicio del día de hoy en la zona horaria del negocio, como expresión SQL ($n = zona). */
const TODAY_START = (tzParam: string) => `(date_trunc('day', now() AT TIME ZONE ${tzParam}) AT TIME ZONE ${tzParam})`;

/** Primer nombre para cocina (sin apellido; quita prefijos como "[DEMO]"). */
export function firstName(fullName: string): string {
  return fullName.split(/\s+/).find((word) => /^\p{L}/u.test(word)) ?? fullName.split(/\s+/)[0] ?? "";
}

// ──────────────────── Catálogo para tomar pedidos ────────────────────

export interface OrderableProduct {
  id: number;
  categoryId: number;
  categoryName: string;
  productType: "SIMPLE" | "COMBO";
  name: string;
  description: string;
  basePriceCents: number;
  isAvailable: boolean;
  /** Se ofrece por WhatsApp (el bot no vende productos ocultos). */
  isVisibleWhatsapp: boolean;
  variants: { id: number; name: string; priceCents: number; isAvailable: boolean }[];
  extras: { id: number; name: string; priceCents: number; isAvailable: boolean }[];
  comboComponents: ComboComponent[] | null;
}

interface OrderableRow {
  id: string;
  category_id: string;
  category_name: string;
  product_type: "SIMPLE" | "COMBO";
  name: string;
  description: string;
  base_price_cents: string;
  is_available: boolean;
  is_visible_whatsapp: boolean;
  variants: { id: number; name: string; price_cents: number; is_available: boolean }[];
  extras: { id: number; name: string; price_cents: number; is_available: boolean }[];
  combo_components: { name: string; variant_name: string | null; quantity: number }[] | null;
}

// Disponibilidad efectiva: producto vigente y disponible; en combos, todos sus componentes también.
const ORDERABLE_SQL = `
  SELECT p.id, p.category_id, c.name AS category_name, p.product_type, p.name, p.description, p.base_price_cents, p.is_visible_whatsapp,
         (p.archived_at IS NULL AND p.is_available AND coalesce(ci.all_available, true)) AS is_available,
         coalesce((SELECT json_agg(json_build_object('id', v.id, 'name', v.name, 'price_cents', v.price_cents, 'is_available', v.is_available)
                                   ORDER BY v.sort_order, v.id)
                     FROM product_variants v WHERE v.product_id = p.id), '[]') AS variants,
         coalesce((SELECT json_agg(json_build_object('id', e.id, 'name', e.name, 'price_cents', e.price_cents, 'is_available', e.is_available)
                                   ORDER BY e.sort_order, e.id)
                     FROM product_extras e WHERE e.product_id = p.id), '[]') AS extras,
         CASE WHEN p.product_type = 'COMBO' THEN
           coalesce((SELECT json_agg(json_build_object('name', ip.name, 'variant_name', iv.name, 'quantity', i.quantity)
                                     ORDER BY i.sort_order, i.id)
                       FROM product_combo_items i
                       JOIN products ip ON ip.id = i.item_product_id
                       LEFT JOIN product_variants iv ON iv.id = i.item_variant_id
                      WHERE i.combo_product_id = p.id), '[]')
         END AS combo_components
    FROM products p
    JOIN categories c ON c.id = p.category_id
    LEFT JOIN LATERAL (
      SELECT bool_and(ip.is_available AND ip.archived_at IS NULL) AS all_available
        FROM product_combo_items i JOIN products ip ON ip.id = i.item_product_id
       WHERE i.combo_product_id = p.id
    ) ci ON true`;

const toOrderable = (row: OrderableRow): OrderableProduct => ({
  id: Number(row.id),
  categoryId: Number(row.category_id),
  categoryName: row.category_name,
  productType: row.product_type,
  name: row.name,
  description: row.description,
  basePriceCents: Number(row.base_price_cents),
  isAvailable: row.is_available,
  isVisibleWhatsapp: row.is_visible_whatsapp,
  variants: row.variants.map((v) => ({ id: Number(v.id), name: v.name, priceCents: Number(v.price_cents), isAvailable: v.is_available })),
  extras: row.extras.map((e) => ({ id: Number(e.id), name: e.name, priceCents: Number(e.price_cents), isAvailable: e.is_available })),
  comboComponents: row.combo_components?.map((c) => ({ name: c.name, variantName: c.variant_name, quantity: c.quantity })) ?? null,
});

/** Productos pedidos, con precios vigentes leídos de la base (fuente de verdad). */
export async function findOrderableProducts(ids: number[], db: Queryable): Promise<Map<number, OrderableProduct>> {
  if (ids.length === 0) return new Map();
  const result = await query<OrderableRow>(`${ORDERABLE_SQL} WHERE p.id = ANY($1::bigint[])`, [ids], db);
  return new Map(result.rows.map((row) => [Number(row.id), toOrderable(row)]));
}

/** Catálogo para el formulario de pedidos: productos vigentes con disponibilidad efectiva. */
export async function listOrderCatalog(db?: Queryable): Promise<OrderableProduct[]> {
  const result = await query<OrderableRow>(
    `${ORDERABLE_SQL} WHERE p.archived_at IS NULL AND c.is_active ORDER BY c.sort_order, c.id, p.sort_order, lower(p.name)`,
    [],
    db,
  );
  return result.rows.map(toOrderable);
}

// ──────────────────── Datos de referencia del pedido ────────────────────

export async function findCustomerForOrder(id: number, db: Queryable): Promise<{ fullName: string; phoneE164: string } | null> {
  const result = await query<{ full_name: string; phone_e164: string }>("SELECT full_name, phone_e164 FROM customers WHERE id = $1", [id], db);
  const row = result.rows[0];
  return row ? { fullName: row.full_name, phoneE164: row.phone_e164 } : null;
}

export async function findCustomerAddress(
  customerId: number,
  addressId: number,
  db: Queryable,
): Promise<{ street: string; details: string; deliveryInstructions: string; zoneId: number | null } | null> {
  const result = await query<{ street: string; details: string; delivery_instructions: string; zone_id: string | null }>(
    "SELECT street, details, delivery_instructions, zone_id FROM customer_addresses WHERE id = $1 AND customer_id = $2",
    [addressId, customerId],
    db,
  );
  const row = result.rows[0];
  return row ? { street: row.street, details: row.details, deliveryInstructions: row.delivery_instructions, zoneId: row.zone_id ? Number(row.zone_id) : null } : null;
}

export async function findActiveZone(id: number, db: Queryable): Promise<{ id: number; name: string; feeCents: number } | null> {
  const result = await query<{ id: string; name: string; fee_cents: string }>(
    "SELECT id, name, fee_cents FROM delivery_zones WHERE id = $1 AND is_active",
    [id],
    db,
  );
  const row = result.rows[0];
  return row ? { id: Number(row.id), name: row.name, feeCents: Number(row.fee_cents) } : null;
}

export async function isPaymentMethodEnabled(code: string, db: Queryable): Promise<boolean> {
  const result = await query("SELECT 1 FROM payment_methods WHERE code = $1 AND is_enabled", [code], db);
  return (result.rowCount ?? 0) > 0;
}

export interface OrderRules {
  minOrderCents: number;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  prepTimeMinutes: number;
  /** Apagado: el delivery no pide zona y el envío es sin cargo. */
  deliveryZonesEnabled: boolean;
}

export async function getOrderRules(db: Queryable): Promise<OrderRules> {
  const result = await query<{
    min_order_cents: string;
    pickup_enabled: boolean;
    delivery_enabled: boolean;
    prep_time_minutes: number;
    delivery_zones_enabled: boolean;
  }>(
    "SELECT min_order_cents, pickup_enabled, delivery_enabled, prep_time_minutes, delivery_zones_enabled FROM business_settings WHERE id = 1",
    [],
    db,
  );
  const row = result.rows[0];
  return {
    minOrderCents: Number(row?.min_order_cents ?? 0),
    pickupEnabled: row?.pickup_enabled ?? true,
    deliveryEnabled: row?.delivery_enabled ?? true,
    prepTimeMinutes: row?.prep_time_minutes ?? 25,
    deliveryZonesEnabled: row?.delivery_zones_enabled ?? true,
  };
}

// ──────────────────────────── Escritura ────────────────────────────

export interface OrderRowInput {
  deliveryType: DeliveryType;
  paymentMethod: string;
  deliveryAddress: string | null;
  deliveryDetails: string;
  deliveryInstructions: string;
  deliveryZoneId: number | null;
  deliveryZoneName: string | null;
  kitchenNotes: string;
  subtotalCents: number;
  deliveryFeeCents: number;
  totalCents: number;
}

export interface OrderItemRow {
  productId: number;
  variantId: number | null;
  productType: "SIMPLE" | "COMBO";
  productName: string;
  variantName: string | null;
  quantity: number;
  unitPriceCents: number;
  extrasUnitCents: number;
  lineTotalCents: number;
  comboComponents: ComboComponent[] | null;
  extras: { extraId: number; name: string; priceCents: number }[];
}

export async function insertOrder(
  input: OrderRowInput & { customerId: number; customerName: string; customerPhone: string; createdBy: number | null; source: "PANEL" | "WHATSAPP" },
  db: Queryable,
): Promise<{ id: number; number: number }> {
  const result = await query<{ id: string; number: string }>(
    `INSERT INTO orders (customer_id, customer_name, customer_phone_e164, delivery_type, payment_method_code,
                         delivery_address, delivery_details, delivery_instructions, delivery_zone_id, delivery_zone_name,
                         kitchen_notes, subtotal_cents, delivery_fee_cents, total_cents, created_by, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     RETURNING id, number`,
    [
      input.customerId,
      input.customerName,
      input.customerPhone,
      input.deliveryType,
      input.paymentMethod,
      input.deliveryAddress,
      input.deliveryDetails,
      input.deliveryInstructions,
      input.deliveryZoneId,
      input.deliveryZoneName,
      input.kitchenNotes,
      input.subtotalCents,
      input.deliveryFeeCents,
      input.totalCents,
      input.createdBy,
      input.source,
    ],
    db,
  );
  return { id: Number(result.rows[0]!.id), number: Number(result.rows[0]!.number) };
}

/** Actualiza los datos editables e incrementa la versión. */
export async function updateOrderRow(id: number, input: OrderRowInput, db: Queryable): Promise<number> {
  const result = await query<{ version: number }>(
    `UPDATE orders
        SET delivery_type = $2, payment_method_code = $3, delivery_address = $4, delivery_details = $5,
            delivery_instructions = $6, delivery_zone_id = $7, delivery_zone_name = $8, kitchen_notes = $9,
            subtotal_cents = $10, delivery_fee_cents = $11, total_cents = $12, version = version + 1
      WHERE id = $1
      RETURNING version`,
    [
      id,
      input.deliveryType,
      input.paymentMethod,
      input.deliveryAddress,
      input.deliveryDetails,
      input.deliveryInstructions,
      input.deliveryZoneId,
      input.deliveryZoneName,
      input.kitchenNotes,
      input.subtotalCents,
      input.deliveryFeeCents,
      input.totalCents,
    ],
    db,
  );
  return result.rows[0]!.version;
}

export async function deleteOrderItems(orderId: number, db: Queryable): Promise<void> {
  await query("DELETE FROM order_items WHERE order_id = $1", [orderId], db);
}

export async function insertOrderItems(orderId: number, items: OrderItemRow[], db: Queryable): Promise<void> {
  for (const [index, item] of items.entries()) {
    const result = await query<{ id: string }>(
      `INSERT INTO order_items (order_id, product_id, variant_id, product_type, product_name, variant_name, quantity,
                                unit_price_cents, extras_unit_cents, line_total_cents, combo_components, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING id`,
      [
        orderId,
        item.productId,
        item.variantId,
        item.productType,
        item.productName,
        item.variantName,
        item.quantity,
        item.unitPriceCents,
        item.extrasUnitCents,
        item.lineTotalCents,
        item.comboComponents === null ? null : JSON.stringify(item.comboComponents),
        index,
      ],
      db,
    );
    const itemId = Number(result.rows[0]!.id);
    for (const extra of item.extras) {
      await query(
        "INSERT INTO order_item_extras (order_item_id, extra_id, name, price_cents) VALUES ($1, $2, $3, $4)",
        [itemId, extra.extraId, extra.name, extra.priceCents],
        db,
      );
    }
  }
}

/** Bloquea el pedido para modificarlo (SELECT … FOR UPDATE). */
export async function lockOrder(id: number, db: Queryable): Promise<OrderLockRow | null> {
  const result = await query<{
    id: string;
    number: string;
    status: OrderStatus;
    delivery_type: DeliveryType;
    version: number;
    customer_id: string;
    total_cents: string;
    paid_cents: string;
    payment_status: PaymentStatus;
  }>(
    `SELECT id, number, status, delivery_type, version, customer_id, total_cents, paid_cents, payment_status
       FROM orders WHERE id = $1 FOR UPDATE`,
    [id],
    db,
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: Number(row.id),
    number: Number(row.number),
    status: row.status,
    deliveryType: row.delivery_type,
    version: row.version,
    customerId: Number(row.customer_id),
    totalCents: Number(row.total_cents),
    paidCents: Number(row.paid_cents),
    paymentStatus: row.payment_status,
  };
}

/**
 * Cambia el estado, registra la hora de la etapa e incrementa la versión.
 * `timestampColumn` proviene de STATUS_TIMESTAMP_COLUMN (lista cerrada), nunca de la entrada del usuario.
 */
export async function updateOrderStatus(
  id: number,
  to: OrderStatus,
  timestampColumn: string | undefined,
  cancelReason: string | null,
  db: Queryable,
): Promise<{ version: number; updatedAt: string }> {
  if (timestampColumn && !/^[a-z_]+_at$/.test(timestampColumn)) throw new Error("Columna de fecha inválida");
  const setTimestamp = timestampColumn ? `, ${timestampColumn} = now()` : "";
  const result = await query<{ version: number; updated_at: Date }>(
    `UPDATE orders
        SET status = $2, cancel_reason = $3, status_changed_at = now(), version = version + 1${setTimestamp}
      WHERE id = $1
      RETURNING version, updated_at`,
    [id, to, to === "CANCELLED" ? cancelReason : null],
    db,
  );
  const row = result.rows[0]!;
  return { version: row.version, updatedAt: isoRequired(row.updated_at) };
}

export async function insertStatusHistory(
  entry: { orderId: number; fromStatus: OrderStatus | null; toStatus: OrderStatus; actorUserId: number | null; origin: OrderOrigin; reason: string | null },
  db: Queryable,
): Promise<void> {
  await query(
    `INSERT INTO order_status_history (order_id, from_status, to_status, actor_user_id, origin, reason)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [entry.orderId, entry.fromStatus, entry.toStatus, entry.actorUserId, entry.origin, entry.reason],
    db,
  );
}

export async function insertPayment(
  input: { orderId: number; amountCents: number; paymentMethod: string; reference: string; recordedBy: number },
  db: Queryable,
): Promise<number> {
  const result = await query<{ id: string }>(
    `INSERT INTO order_payments (order_id, amount_cents, payment_method_code, reference, recorded_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [input.orderId, input.amountCents, input.paymentMethod, input.reference, input.recordedBy],
    db,
  );
  return Number(result.rows[0]!.id);
}

/**
 * Suma un cobro al pedido y deriva el estado de pago. No incrementa `version`:
 * un cobro no debe provocar conflictos con los cambios de estado de cocina.
 */
export async function applyPayment(orderId: number, amountCents: number, db: Queryable): Promise<{ paidCents: number; paymentStatus: PaymentStatus }> {
  const result = await query<{ paid_cents: string; payment_status: PaymentStatus }>(
    `UPDATE orders
        SET paid_cents = paid_cents + $2,
            payment_status = CASE WHEN paid_cents + $2 >= total_cents THEN 'PAID' ELSE payment_status END
      WHERE id = $1
      RETURNING paid_cents, payment_status`,
    [orderId, amountCents],
    db,
  );
  const row = result.rows[0]!;
  return { paidCents: Number(row.paid_cents), paymentStatus: row.payment_status };
}

// ──────────────────────────── Lectura ────────────────────────────

interface OrderBaseRow {
  id: string;
  number: string;
  status: OrderStatus;
  delivery_type: DeliveryType;
  payment_status: PaymentStatus;
  payment_method_code: string;
  payment_method_name: string;
  customer_id: string;
  customer_name: string;
  customer_phone_e164: string;
  delivery_address: string | null;
  delivery_details: string;
  delivery_zone_name: string | null;
  kitchen_notes: string;
  total_cents: string;
  paid_cents: string;
  version: number;
  created_at: Date;
  updated_at: Date;
  status_changed_at: Date;
  source: "PANEL" | "WHATSAPP";
}

const BASE_COLUMNS = `
  o.id, o.number, o.status, o.delivery_type, o.payment_status, o.payment_method_code, pm.name AS payment_method_name,
  o.customer_id, o.customer_name, o.customer_phone_e164, o.delivery_address, o.delivery_details, o.delivery_zone_name,
  o.kitchen_notes, o.total_cents, o.paid_cents, o.version, o.created_at, o.updated_at, o.status_changed_at, o.source`;

const fullAddress = (street: string | null, details: string) => (street === null ? null : details ? `${street}, ${details}` : street);

function toBase(row: OrderBaseRow): Omit<OrderListItem, "items"> {
  return {
    id: Number(row.id),
    number: Number(row.number),
    status: row.status,
    deliveryType: row.delivery_type,
    paymentStatus: row.payment_status,
    paymentMethod: row.payment_method_code,
    paymentMethodName: row.payment_method_name,
    customerId: Number(row.customer_id),
    customerName: row.customer_name,
    customerPhone: row.customer_phone_e164,
    deliveryAddress: fullAddress(row.delivery_address, row.delivery_details),
    deliveryZoneName: row.delivery_zone_name,
    kitchenNotes: row.kitchen_notes,
    totalCents: Number(row.total_cents),
    paidCents: Number(row.paid_cents),
    version: row.version,
    createdAt: isoRequired(row.created_at),
    updatedAt: isoRequired(row.updated_at),
    statusChangedAt: isoRequired(row.status_changed_at),
    source: row.source,
  };
}

/**
 * Búsqueda libre sobre `orders o`: nombre del cliente, producto, número de pedido o dígitos del teléfono.
 * Agrega sus parámetros al final de `values` y devuelve la condición SQL.
 */
export function orderSearchCondition(q: string, values: unknown[]): string {
  const digits = q.replace(/\D/g, "");
  values.push(likePattern(q));
  const textParam = `$${values.length}`;
  const conditions = [`o.customer_name ILIKE ${textParam}`, `EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.product_name ILIKE ${textParam})`];
  if (digits.length > 0 && digits.length <= 12) {
    values.push(Number(digits));
    conditions.push(`o.number = $${values.length}`);
  }
  if (digits.length >= 3) {
    values.push(`%${digits}%`);
    conditions.push(`o.customer_phone_e164 LIKE $${values.length}`);
  }
  return `(${conditions.join(" OR ")})`;
}

export interface OrderFilters {
  status?: OrderStatus | "ACTIVE" | null;
  deliveryType?: DeliveryType | null;
  paymentStatus?: PaymentStatus | null;
  paymentMethod?: string | null;
  q?: string | null;
}

/**
 * Pedidos del día y pedidos activos de días anteriores (la pantalla operativa).
 * El historial completo con rango de fechas está en `repositories/history.ts`.
 */
export async function listOrders(filters: OrderFilters, limit: number, db?: Queryable): Promise<OrderListItem[]> {
  const values: unknown[] = [BUSINESS_TIMEZONE];
  const where = [`(o.status NOT IN ('DELIVERED', 'PICKED_UP', 'CANCELLED') OR o.created_at >= ${TODAY_START("$1")})`];
  const add = (sql: (param: string) => string, value: unknown) => {
    values.push(value);
    where.push(sql(`$${values.length}`));
  };
  if (filters.status === "ACTIVE") where.push("o.status NOT IN ('DELIVERED', 'PICKED_UP', 'CANCELLED')");
  else if (filters.status) add((p) => `o.status = ${p}`, filters.status);
  if (filters.deliveryType) add((p) => `o.delivery_type = ${p}`, filters.deliveryType);
  if (filters.paymentStatus) add((p) => `o.payment_status = ${p}`, filters.paymentStatus);
  if (filters.paymentMethod) add((p) => `o.payment_method_code = ${p}`, filters.paymentMethod);
  const q = filters.q?.trim();
  if (q) where.push(orderSearchCondition(q, values));
  values.push(limit);
  const result = await query<OrderBaseRow & { items: { quantity: number; product_name: string; variant_name: string | null }[] }>(
    `SELECT ${BASE_COLUMNS},
            coalesce((SELECT json_agg(json_build_object('quantity', i.quantity, 'product_name', i.product_name, 'variant_name', i.variant_name)
                                      ORDER BY i.sort_order, i.id)
                        FROM order_items i WHERE i.order_id = o.id), '[]') AS items
       FROM orders o
       JOIN payment_methods pm ON pm.code = o.payment_method_code
      WHERE ${where.join(" AND ")}
      ORDER BY o.created_at DESC, o.id DESC
      LIMIT $${values.length}`,
    values,
    db,
  );
  return result.rows.map((row) => ({
    ...toBase(row),
    items: row.items.map((i) => ({ quantity: i.quantity, productName: i.product_name, variantName: i.variant_name })),
  }));
}

export interface OrderSummary {
  todayCount: number;
  byStatus: Record<OrderStatus, number>;
  byDeliveryType: Record<DeliveryType, number>;
  unpaidCount: number;
  paidCount: number;
  /** Promedio real de minutos entre confirmación y listo, pedidos listos hoy. null si no hay datos. */
  avgPrepMinutesToday: number | null;
}

/** KPIs de la pantalla de pedidos: mismo alcance que listOrders (hoy + activos). */
export async function orderSummary(db?: Queryable): Promise<OrderSummary> {
  const scope = `(status NOT IN ('DELIVERED', 'PICKED_UP', 'CANCELLED') OR created_at >= ${TODAY_START("$1")})`;
  const [statusResult, totalsResult] = await Promise.all([
    query<{ status: OrderStatus; n: string }>(`SELECT status, count(*) AS n FROM orders WHERE ${scope} GROUP BY status`, [BUSINESS_TIMEZONE], db),
    query<{ today: string; delivery: string; pickup: string; unpaid: string; paid: string; avg_prep: string | null }>(
      `SELECT count(*) FILTER (WHERE created_at >= ${TODAY_START("$1")} AND status <> 'CANCELLED') AS today,
              count(*) FILTER (WHERE ${scope} AND delivery_type = 'DELIVERY') AS delivery,
              count(*) FILTER (WHERE ${scope} AND delivery_type = 'PICKUP') AS pickup,
              count(*) FILTER (WHERE ${scope} AND payment_status = 'UNPAID' AND status <> 'CANCELLED') AS unpaid,
              count(*) FILTER (WHERE ${scope} AND payment_status = 'PAID') AS paid,
              round(avg(extract(epoch FROM ready_at - confirmed_at) / 60)
                    FILTER (WHERE ready_at >= ${TODAY_START("$1")} AND confirmed_at IS NOT NULL)) AS avg_prep
         FROM orders`,
      [BUSINESS_TIMEZONE],
      db,
    ),
  ]);
  const byStatus = Object.fromEntries(
    ["NEW", "CONFIRMED", "PREPARING", "READY", "OUT_FOR_DELIVERY", "DELIVERED", "PICKED_UP", "CANCELLED"].map((s) => [s, 0]),
  ) as Record<OrderStatus, number>;
  for (const row of statusResult.rows) byStatus[row.status] = Number(row.n);
  const totals = totalsResult.rows[0]!;
  return {
    todayCount: Number(totals.today),
    byStatus,
    byDeliveryType: { DELIVERY: Number(totals.delivery), PICKUP: Number(totals.pickup) },
    unpaidCount: Number(totals.unpaid),
    paidCount: Number(totals.paid),
    avgPrepMinutesToday: totals.avg_prep === null ? null : Number(totals.avg_prep),
  };
}

export async function findOrderDetail(id: number, db?: Queryable): Promise<OrderDetail | null> {
  const result = await query<
    OrderBaseRow & {
      source: "PANEL" | "WHATSAPP";
      subtotal_cents: string;
      delivery_fee_cents: string;
      delivery_instructions: string;
      delivery_zone_id: string | null;
      cancel_reason: string | null;
      created_by_name: string | null;
    }
  >(
    `SELECT ${BASE_COLUMNS}, o.subtotal_cents, o.delivery_fee_cents, o.delivery_instructions, o.delivery_zone_id,
            o.cancel_reason, u.display_name AS created_by_name
       FROM orders o
       JOIN payment_methods pm ON pm.code = o.payment_method_code
       LEFT JOIN users u ON u.id = o.created_by
      WHERE o.id = $1`,
    [id],
    db,
  );
  const row = result.rows[0];
  if (!row) return null;

  const [items, payments, history] = await Promise.all([
    query<{
      id: string;
      product_id: string;
      variant_id: string | null;
      product_type: "SIMPLE" | "COMBO";
      product_name: string;
      variant_name: string | null;
      quantity: number;
      unit_price_cents: string;
      extras_unit_cents: string;
      line_total_cents: string;
      combo_components: ComboComponent[] | null;
      extras: { extra_id: number | null; name: string; price_cents: number }[];
    }>(
      `SELECT i.id, i.product_id, i.variant_id, i.product_type, i.product_name, i.variant_name, i.quantity,
              i.unit_price_cents, i.extras_unit_cents, i.line_total_cents, i.combo_components,
              coalesce((SELECT json_agg(json_build_object('extra_id', e.extra_id, 'name', e.name, 'price_cents', e.price_cents) ORDER BY e.id)
                          FROM order_item_extras e WHERE e.order_item_id = i.id), '[]') AS extras
         FROM order_items i WHERE i.order_id = $1 ORDER BY i.sort_order, i.id`,
      [id],
      db,
    ),
    query<{ id: string; amount_cents: string; payment_method_code: string; method_name: string; reference: string; recorded_by: string | null; created_at: Date }>(
      `SELECT p.id, p.amount_cents, p.payment_method_code, pm.name AS method_name, p.reference, u.display_name AS recorded_by, p.created_at
         FROM order_payments p
         JOIN payment_methods pm ON pm.code = p.payment_method_code
         LEFT JOIN users u ON u.id = p.recorded_by
        WHERE p.order_id = $1 ORDER BY p.created_at, p.id`,
      [id],
      db,
    ),
    query<{ from_status: OrderStatus | null; to_status: OrderStatus; actor_name: string | null; origin: OrderOrigin; reason: string | null; created_at: Date }>(
      `SELECT h.from_status, h.to_status, u.display_name AS actor_name, h.origin, h.reason, h.created_at
         FROM order_status_history h LEFT JOIN users u ON u.id = h.actor_user_id
        WHERE h.order_id = $1 ORDER BY h.created_at, h.id`,
      [id],
      db,
    ),
  ]);

  return {
    ...toBase(row),
    source: row.source,
    subtotalCents: Number(row.subtotal_cents),
    deliveryFeeCents: Number(row.delivery_fee_cents),
    deliveryStreet: row.delivery_address,
    deliveryDetails: row.delivery_details,
    deliveryInstructions: row.delivery_instructions,
    deliveryZoneId: row.delivery_zone_id ? Number(row.delivery_zone_id) : null,
    cancelReason: row.cancel_reason,
    createdByName: row.created_by_name,
    items: items.rows.map((i) => ({
      id: Number(i.id),
      productId: Number(i.product_id),
      variantId: i.variant_id ? Number(i.variant_id) : null,
      productType: i.product_type,
      productName: i.product_name,
      variantName: i.variant_name,
      quantity: i.quantity,
      unitPriceCents: Number(i.unit_price_cents),
      extrasUnitCents: Number(i.extras_unit_cents),
      lineTotalCents: Number(i.line_total_cents),
      comboComponents: i.combo_components,
      extras: i.extras.map((e) => ({ extraId: e.extra_id === null ? null : Number(e.extra_id), name: e.name, priceCents: Number(e.price_cents) })),
    })),
    payments: payments.rows.map((p) => ({
      id: Number(p.id),
      amountCents: Number(p.amount_cents),
      paymentMethod: p.payment_method_code,
      paymentMethodName: p.method_name,
      reference: p.reference,
      recordedBy: p.recorded_by,
      createdAt: isoRequired(p.created_at),
    })),
    history: history.rows.map((h) => ({
      fromStatus: h.from_status,
      toStatus: h.to_status,
      actorName: h.actor_name,
      origin: h.origin,
      reason: h.reason,
      createdAt: isoRequired(h.created_at),
    })),
  };
}

// ─────────────────────────── Historial ───────────────────────────

export interface OrderHistoryFilters {
  from: string;
  to: string;
  status: HistoryStatusFilter | null;
  deliveryType: DeliveryType | null;
  q: string;
}

export interface OrderHistoryPage {
  items: OrderListItem[];
  total: number;
  cancelledCount: number;
  /** Suma de los totales de los pedidos no cancelados del filtro (todas las páginas). */
  amountCents: number;
}

/** Pedidos de cualquier fecha (por día de alta), con filtros y paginado. Más nuevos primero. */
export async function listOrderHistory(filters: OrderHistoryFilters, page: { limit: number; offset: number }, db?: Queryable): Promise<OrderHistoryPage> {
  const values: unknown[] = [];
  const where: string[] = [];
  addDayRange("o.created_at", filters, values, where);
  if (filters.status === "FINISHED") where.push("o.status IN ('DELIVERED', 'PICKED_UP')");
  else if (filters.status === "ACTIVE") where.push("o.status NOT IN ('DELIVERED', 'PICKED_UP', 'CANCELLED')");
  else if (filters.status) {
    values.push(filters.status);
    where.push(`o.status = $${values.length}`);
  }
  if (filters.deliveryType) {
    values.push(filters.deliveryType);
    where.push(`o.delivery_type = $${values.length}`);
  }
  if (filters.q) where.push(orderSearchCondition(filters.q, values));
  const whereSql = where.join(" AND ");

  const totals = await query<{ total: string; cancelled: string; amount: string }>(
    `SELECT count(*) AS total, count(*) FILTER (WHERE o.status = 'CANCELLED') AS cancelled,
            coalesce(sum(o.total_cents) FILTER (WHERE o.status <> 'CANCELLED'), 0) AS amount
       FROM orders o WHERE ${whereSql}`,
    values,
    db,
  );
  const pageValues = [...values, page.limit, page.offset];
  const result = await query<OrderBaseRow & { items: { quantity: number; product_name: string; variant_name: string | null }[] }>(
    `SELECT ${BASE_COLUMNS},
            coalesce((SELECT json_agg(json_build_object('quantity', i.quantity, 'product_name', i.product_name, 'variant_name', i.variant_name)
                                      ORDER BY i.sort_order, i.id)
                        FROM order_items i WHERE i.order_id = o.id), '[]') AS items
       FROM orders o
       JOIN payment_methods pm ON pm.code = o.payment_method_code
      WHERE ${whereSql}
      ORDER BY o.created_at DESC, o.id DESC
      LIMIT $${pageValues.length - 1} OFFSET $${pageValues.length}`,
    pageValues,
    db,
  );
  const row = totals.rows[0]!;
  return {
    items: result.rows.map((r) => ({
      ...toBase(r),
      items: r.items.map((i) => ({ quantity: i.quantity, productName: i.product_name, variantName: i.variant_name })),
    })),
    total: Number(row.total),
    cancelledCount: Number(row.cancelled),
    amountCents: Number(row.amount),
  };
}

export interface StatusChangeFilters {
  from: string;
  to: string;
  change: HistoryChangeFilter | null;
  actor: HistoryActorFilter | null;
  q: string;
}

export interface StatusChangeEntry extends OrderHistoryEntry {
  id: number;
  orderId: number;
  orderNumber: number;
  customerName: string;
}

/** Auditoría: cambios de estado de todos los pedidos en el rango (por fecha del cambio). Más nuevos primero. */
export async function listStatusChanges(
  filters: StatusChangeFilters,
  page: { limit: number; offset: number },
  db?: Queryable,
): Promise<{ items: StatusChangeEntry[]; total: number }> {
  const values: unknown[] = [];
  const where: string[] = [];
  addDayRange("h.created_at", filters, values, where);
  if (filters.change === "CREATED") where.push("h.from_status IS NULL");
  else if (filters.change) {
    values.push(filters.change);
    where.push(`h.from_status IS NOT NULL AND h.to_status = $${values.length}`);
  }
  if (filters.actor?.kind === "USER") {
    values.push(filters.actor.userId);
    where.push(`h.actor_user_id = $${values.length}`);
  } else if (filters.actor?.kind === "BOT") where.push("h.actor_user_id IS NULL AND h.origin = 'BOT'");
  else if (filters.actor?.kind === "SYSTEM") where.push("h.actor_user_id IS NULL AND h.origin <> 'BOT'");
  if (filters.q) where.push(orderSearchCondition(filters.q, values));
  const whereSql = where.join(" AND ");

  const count = await query<{ n: string }>(`SELECT count(*) AS n FROM order_status_history h JOIN orders o ON o.id = h.order_id WHERE ${whereSql}`, values, db);
  const pageValues = [...values, page.limit, page.offset];
  const result = await query<{
    id: string;
    order_id: string;
    number: string;
    customer_name: string;
    from_status: OrderStatus | null;
    to_status: OrderStatus;
    actor_name: string | null;
    origin: OrderOrigin;
    reason: string | null;
    created_at: Date;
  }>(
    `SELECT h.id, h.order_id, o.number, o.customer_name, h.from_status, h.to_status, u.display_name AS actor_name, h.origin, h.reason, h.created_at
       FROM order_status_history h
       JOIN orders o ON o.id = h.order_id
       LEFT JOIN users u ON u.id = h.actor_user_id
      WHERE ${whereSql}
      ORDER BY h.created_at DESC, h.id DESC
      LIMIT $${pageValues.length - 1} OFFSET $${pageValues.length}`,
    pageValues,
    db,
  );
  return {
    items: result.rows.map((h) => ({
      id: Number(h.id),
      orderId: Number(h.order_id),
      orderNumber: Number(h.number),
      customerName: h.customer_name,
      fromStatus: h.from_status,
      toStatus: h.to_status,
      actorName: h.actor_name,
      origin: h.origin,
      reason: h.reason,
      createdAt: isoRequired(h.created_at),
    })),
    total: Number(count.rows[0]!.n),
  };
}

// ──────────────────────────── Cocina ────────────────────────────

interface KitchenRow {
  id: string;
  number: string;
  status: OrderStatus;
  delivery_type: DeliveryType;
  customer_name: string;
  customer_phone_e164: string;
  delivery_address: string | null;
  delivery_details: string;
  delivery_instructions: string;
  delivery_zone_name: string | null;
  kitchen_notes: string;
  total_cents: string;
  payment_status: PaymentStatus;
  version: number;
  created_at: Date;
  status_changed_at: Date;
  confirmed_at: Date | null;
  preparing_at: Date | null;
  ready_at: Date | null;
  out_for_delivery_at: Date | null;
  items: { quantity: number; product_name: string; variant_name: string | null; extras: string[]; combo_components: ComboComponent[] | null }[];
}

const KITCHEN_SQL = `
  SELECT o.id, o.number, o.status, o.delivery_type, o.customer_name, o.customer_phone_e164, o.delivery_address,
         o.delivery_details, o.delivery_instructions, o.delivery_zone_name, o.kitchen_notes, o.total_cents, o.payment_status,
         o.version, o.created_at, o.status_changed_at, o.confirmed_at, o.preparing_at, o.ready_at, o.out_for_delivery_at,
         coalesce((SELECT json_agg(json_build_object(
                     'quantity', i.quantity, 'product_name', i.product_name, 'variant_name', i.variant_name,
                     'combo_components', i.combo_components,
                     'extras', coalesce((SELECT json_agg(e.name ORDER BY e.id) FROM order_item_extras e WHERE e.order_item_id = i.id), '[]'))
                   ORDER BY i.sort_order, i.id)
                     FROM order_items i WHERE i.order_id = o.id), '[]') AS items
    FROM orders o`;

/**
 * Proyección del tablero. Para KITCHEN se arma una proyección reducida EN EL SERVIDOR
 * (sin teléfono, dirección, importes ni estado de pago; solo nombre de pila).
 */
function toKitchenOrder(row: KitchenRow, full: boolean): KitchenOrder {
  const order: KitchenOrder = {
    id: Number(row.id),
    number: Number(row.number),
    status: row.status,
    deliveryType: row.delivery_type,
    customerFirstName: firstName(row.customer_name),
    kitchenNotes: row.kitchen_notes,
    version: row.version,
    createdAt: isoRequired(row.created_at),
    statusChangedAt: isoRequired(row.status_changed_at),
    confirmedAt: iso(row.confirmed_at),
    preparingAt: iso(row.preparing_at),
    readyAt: iso(row.ready_at),
    outForDeliveryAt: iso(row.out_for_delivery_at),
    items: row.items.map((i) => ({
      quantity: i.quantity,
      productName: i.product_name,
      variantName: i.variant_name,
      extras: i.extras,
      comboComponents: i.combo_components,
    })),
  };
  if (full) {
    order.contact = {
      customerName: row.customer_name,
      phone: row.customer_phone_e164,
      address: fullAddress(row.delivery_address, row.delivery_details),
      instructions: row.delivery_instructions,
      zoneName: row.delivery_zone_name,
    };
    order.totalCents = Number(row.total_cents);
    order.paymentStatus = row.payment_status;
  }
  return order;
}

/** Tablero de cocina: todos los pedidos de las 4 columnas, en orden de llegada a su estado. */
export async function kitchenBoard(options: { full: boolean }, db?: Queryable): Promise<KitchenOrder[]> {
  const result = await query<KitchenRow>(
    `${KITCHEN_SQL} WHERE o.status = ANY($1::text[]) ORDER BY o.status_changed_at, o.id`,
    [["CONFIRMED", "PREPARING", "READY", "OUT_FOR_DELIVERY"]],
    db,
  );
  return result.rows.map((row) => toKitchenOrder(row, options.full));
}

// ──────────────────────── Pedidos de un cliente ────────────────────────

export async function listCustomerOrders(
  customerId: number,
  limit: number,
  db?: Queryable,
): Promise<{ id: number; number: number; status: OrderStatus; deliveryType: DeliveryType; totalCents: number; createdAt: string }[]> {
  const result = await query<{ id: string; number: string; status: OrderStatus; delivery_type: DeliveryType; total_cents: string; created_at: Date }>(
    `SELECT id, number, status, delivery_type, total_cents, created_at FROM orders
      WHERE customer_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
    [customerId, limit],
    db,
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    number: Number(row.number),
    status: row.status,
    deliveryType: row.delivery_type,
    totalCents: Number(row.total_cents),
    createdAt: isoRequired(row.created_at),
  }));
}
