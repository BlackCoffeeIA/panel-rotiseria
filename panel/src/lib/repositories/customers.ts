import "server-only";
import { BUSINESS_TIMEZONE } from "@/lib/config";
import { query, type Queryable } from "@/lib/db/pool";
import type { AddressInput, CustomerInput } from "@/lib/validation/customers";

export interface CustomerListItem {
  id: number;
  fullName: string;
  phoneE164: string;
  email: string | null;
  defaultAddress: string | null;
  createdAt: Date;
  /** Pedidos no cancelados (calculado desde `orders`). */
  ordersCount: number;
  /** Suma de pedidos completados (entregados o retirados). */
  totalSpentCents: number;
  lastOrderAt: string | null;
}

export interface CustomerAddress {
  id: number;
  label: string;
  street: string;
  details: string;
  deliveryInstructions: string;
  zoneId: number | null;
  zoneName: string | null;
  isDefault: boolean;
}

export interface CustomerDetail extends CustomerListItem {
  notes: string;
  version: number;
  addresses: CustomerAddress[];
  /** Chat de WhatsApp más reciente del cliente, si tiene. */
  conversationId: number | null;
}

interface CustomerRow {
  id: string;
  full_name: string;
  phone_e164: string;
  email: string | null;
  default_address: string | null;
  created_at: Date;
  orders_count: string;
  total_spent_cents: string;
  last_order_at: Date | null;
}

const toListItem = (row: CustomerRow): CustomerListItem => ({
  id: Number(row.id),
  fullName: row.full_name,
  phoneE164: row.phone_e164,
  email: row.email,
  defaultAddress: row.default_address,
  createdAt: row.created_at,
  ordersCount: Number(row.orders_count),
  totalSpentCents: Number(row.total_spent_cents),
  lastOrderAt: row.last_order_at ? new Date(row.last_order_at).toISOString() : null,
});

// Estadísticas calculadas desde `orders` (no se guardan duplicadas en `customers`).
const STATS_JOIN = `LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE o.status <> 'CANCELLED') AS orders_count,
           coalesce(sum(o.total_cents) FILTER (WHERE o.status IN ('DELIVERED', 'PICKED_UP')), 0) AS total_spent_cents,
           max(o.created_at) FILTER (WHERE o.status <> 'CANCELLED') AS last_order_at
      FROM orders o WHERE o.customer_id = c.id
  ) st ON true`;
const STATS_COLUMNS = "st.orders_count, st.total_spent_cents, st.last_order_at";

const DEFAULT_ADDRESS_SQL = `(SELECT a.street || CASE WHEN a.details <> '' THEN ', ' || a.details ELSE '' END
                               FROM customer_addresses a WHERE a.customer_id = c.id AND a.is_default LIMIT 1)`;

/** Búsqueda por nombre o por dígitos del teléfono, paginada. */
export async function listCustomers(
  filters: { q?: string | null; limit: number; offset: number },
  db?: Queryable,
): Promise<{ items: CustomerListItem[]; total: number }> {
  const values: unknown[] = [];
  let where = "";
  const q = filters.q?.trim();
  if (q) {
    const digits = q.replace(/\D/g, "");
    values.push(`%${q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`);
    where = `WHERE c.full_name ILIKE $1`;
    if (digits.length >= 3) {
      values.push(`%${digits}%`);
      where += ` OR c.phone_e164 LIKE $2`;
    }
  }
  const countResult = await query<{ n: string }>(`SELECT count(*) AS n FROM customers c ${where}`, values, db);
  values.push(filters.limit, filters.offset);
  const result = await query<CustomerRow>(
    `SELECT c.id, c.full_name, c.phone_e164, c.email, c.created_at, ${DEFAULT_ADDRESS_SQL} AS default_address, ${STATS_COLUMNS}
       FROM customers c ${STATS_JOIN} ${where}
      ORDER BY lower(c.full_name), c.id
      LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values,
    db,
  );
  return { items: result.rows.map(toListItem), total: Number(countResult.rows[0]!.n) };
}

export async function customerStats(db?: Queryable) {
  const result = await query<{ total: string; new_this_month: string; total_orders: string; buyers: string; recurring: string }>(
    `SELECT (SELECT count(*) FROM customers) AS total,
            (SELECT count(*) FROM customers
              WHERE created_at >= date_trunc('month', now() AT TIME ZONE $1) AT TIME ZONE $1) AS new_this_month,
            (SELECT count(*) FROM orders WHERE status <> 'CANCELLED') AS total_orders,
            count(*) FILTER (WHERE n >= 1) AS buyers,
            count(*) FILTER (WHERE n >= 2) AS recurring
       FROM (SELECT count(*) AS n FROM orders WHERE status <> 'CANCELLED' GROUP BY customer_id) per_customer`,
    [BUSINESS_TIMEZONE],
    db,
  );
  const row = result.rows[0]!;
  const buyers = Number(row.buyers);
  return {
    total: Number(row.total),
    newThisMonth: Number(row.new_this_month),
    totalOrders: Number(row.total_orders),
    /** % de clientes con 2 o más pedidos sobre los que compraron alguna vez; null si nadie compró. */
    recurringPercent: buyers === 0 ? null : Math.round((Number(row.recurring) / buyers) * 100),
  };
}

export async function findCustomerDetail(id: number, db?: Queryable): Promise<CustomerDetail | null> {
  const result = await query<CustomerRow & { notes: string; version: number; conversation_id: string | null }>(
    `SELECT c.id, c.full_name, c.phone_e164, c.email, c.notes, c.version, c.created_at, ${DEFAULT_ADDRESS_SQL} AS default_address, ${STATS_COLUMNS},
            (SELECT cv.id FROM conversations cv WHERE cv.customer_id = c.id
              ORDER BY cv.last_message_at DESC NULLS LAST, cv.id DESC LIMIT 1) AS conversation_id
       FROM customers c ${STATS_JOIN} WHERE c.id = $1`,
    [id],
    db,
  );
  const row = result.rows[0];
  if (!row) return null;
  const addresses = await listAddresses(id, db);
  return {
    ...toListItem(row),
    notes: row.notes,
    version: row.version,
    addresses,
    conversationId: row.conversation_id === null ? null : Number(row.conversation_id),
  };
}

export async function findCustomerIdByPhone(phoneE164: string, db?: Queryable): Promise<number | null> {
  const result = await query<{ id: string }>("SELECT id FROM customers WHERE phone_e164 = $1", [phoneE164], db);
  return result.rows[0] ? Number(result.rows[0].id) : null;
}

export async function insertCustomer(input: CustomerInput, db: Queryable): Promise<number> {
  const result = await query<{ id: string }>(
    "INSERT INTO customers (full_name, phone_e164, email, notes) VALUES ($1, $2, $3, $4) RETURNING id",
    [input.fullName, input.phoneE164, input.email, input.notes],
    db,
  );
  return Number(result.rows[0]!.id);
}

export async function lockCustomerVersion(id: number, db: Queryable): Promise<{ version: number; phoneE164: string } | null> {
  const result = await query<{ version: number; phone_e164: string }>(
    "SELECT version, phone_e164 FROM customers WHERE id = $1 FOR UPDATE",
    [id],
    db,
  );
  return result.rows[0] ? { version: result.rows[0].version, phoneE164: result.rows[0].phone_e164 } : null;
}

export async function updateCustomerRow(id: number, input: CustomerInput, db: Queryable): Promise<number> {
  const result = await query<{ version: number }>(
    `UPDATE customers SET full_name = $2, phone_e164 = $3, email = $4, notes = $5, version = version + 1
      WHERE id = $1 RETURNING version`,
    [id, input.fullName, input.phoneE164, input.email, input.notes],
    db,
  );
  return result.rows[0]!.version;
}

export async function listAddresses(customerId: number, db?: Queryable): Promise<CustomerAddress[]> {
  const result = await query<{
    id: string;
    label: string;
    street: string;
    details: string;
    delivery_instructions: string;
    zone_id: string | null;
    zone_name: string | null;
    is_default: boolean;
  }>(
    `SELECT a.id, a.label, a.street, a.details, a.delivery_instructions, a.zone_id, z.name AS zone_name, a.is_default
       FROM customer_addresses a LEFT JOIN delivery_zones z ON z.id = a.zone_id
      WHERE a.customer_id = $1
      ORDER BY a.is_default DESC, a.id`,
    [customerId],
    db,
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    label: row.label,
    street: row.street,
    details: row.details,
    deliveryInstructions: row.delivery_instructions,
    zoneId: row.zone_id ? Number(row.zone_id) : null,
    zoneName: row.zone_name,
    isDefault: row.is_default,
  }));
}

/** ¿El cliente ya tiene guardada esta calle? (sin distinguir mayúsculas ni espacios de más). */
export async function hasAddressWithStreet(customerId: number, street: string, db: Queryable): Promise<boolean> {
  const result = await query(
    "SELECT 1 FROM customer_addresses WHERE customer_id = $1 AND lower(btrim(street)) = lower(btrim($2::text)) LIMIT 1",
    [customerId, street],
    db,
  );
  return (result.rowCount ?? 0) > 0;
}

/** Deja como principal la dirección con esta calle (misma comparación que `hasAddressWithStreet`). */
export async function makeDefaultAddressByStreet(customerId: number, street: string, db: Queryable): Promise<void> {
  await clearDefaultAddress(customerId, db);
  await query(
    `UPDATE customer_addresses SET is_default = true
      WHERE id = (SELECT id FROM customer_addresses WHERE customer_id = $1 AND lower(btrim(street)) = lower(btrim($2::text)) ORDER BY id LIMIT 1)`,
    [customerId, street],
    db,
  );
}

export async function countAddresses(customerId: number, db: Queryable): Promise<number> {
  const result = await query<{ n: string }>("SELECT count(*) AS n FROM customer_addresses WHERE customer_id = $1", [customerId], db);
  return Number(result.rows[0]!.n);
}

export async function clearDefaultAddress(customerId: number, db: Queryable): Promise<void> {
  await query("UPDATE customer_addresses SET is_default = false WHERE customer_id = $1 AND is_default", [customerId], db);
}

export async function insertAddress(customerId: number, input: AddressInput, db: Queryable): Promise<number> {
  const result = await query<{ id: string }>(
    `INSERT INTO customer_addresses (customer_id, label, street, details, delivery_instructions, zone_id, is_default)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [customerId, input.label, input.street, input.details, input.deliveryInstructions, input.zoneId, input.isDefault],
    db,
  );
  return Number(result.rows[0]!.id);
}

export async function updateAddressRow(customerId: number, addressId: number, input: AddressInput, db: Queryable): Promise<boolean> {
  const result = await query(
    `UPDATE customer_addresses
        SET label = $3, street = $4, details = $5, delivery_instructions = $6, zone_id = $7, is_default = $8
      WHERE id = $2 AND customer_id = $1`,
    [customerId, addressId, input.label, input.street, input.details, input.deliveryInstructions, input.zoneId, input.isDefault],
    db,
  );
  return (result.rowCount ?? 0) > 0;
}

/** Borra la dirección. Devuelve si era la principal (null si no existía). */
export async function deleteAddressRow(customerId: number, addressId: number, db: Queryable): Promise<boolean | null> {
  const result = await query<{ is_default: boolean }>(
    "DELETE FROM customer_addresses WHERE id = $2 AND customer_id = $1 RETURNING is_default",
    [customerId, addressId],
    db,
  );
  return result.rows[0] ? result.rows[0].is_default : null;
}

export async function promoteOldestAddress(customerId: number, db: Queryable): Promise<void> {
  await query(
    `UPDATE customer_addresses SET is_default = true
      WHERE id = (SELECT id FROM customer_addresses WHERE customer_id = $1 ORDER BY id LIMIT 1)`,
    [customerId],
    db,
  );
}

export async function zoneExists(zoneId: number, db: Queryable): Promise<boolean> {
  const result = await query("SELECT 1 FROM delivery_zones WHERE id = $1", [zoneId], db);
  return (result.rowCount ?? 0) > 0;
}

export async function touchCustomer(customerId: number, db: Queryable): Promise<number> {
  const result = await query<{ version: number }>(
    "UPDATE customers SET version = version + 1 WHERE id = $1 RETURNING version",
    [customerId],
    db,
  );
  return result.rows[0]!.version;
}
