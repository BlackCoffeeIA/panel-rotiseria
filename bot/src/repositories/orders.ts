import { query, type Queryable } from "../db.js";

export interface OrderForNotification {
  id: number;
  number: number;
  status: string;
  deliveryType: "DELIVERY" | "PICKUP";
  customerId: number;
  customerName: string;
  customerPhone: string;
}

/** Lectura de pedidos para avisos. El bot no cambia estados de pedidos. */
export async function findOrderForNotification(id: number, db?: Queryable): Promise<OrderForNotification | null> {
  const result = await query<{
    id: string;
    number: string;
    status: string;
    delivery_type: "DELIVERY" | "PICKUP";
    customer_id: string;
    customer_name: string;
    customer_phone_e164: string;
  }>(
    "SELECT id, number, status, delivery_type, customer_id, customer_name, customer_phone_e164 FROM orders WHERE id = $1",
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
    customerId: Number(row.customer_id),
    customerName: row.customer_name,
    customerPhone: row.customer_phone_e164,
  };
}

export async function findTemplate(code: string, db?: Queryable): Promise<{ body: string; isEnabled: boolean } | null> {
  const result = await query<{ body: string; is_enabled: boolean }>("SELECT body, is_enabled FROM message_templates WHERE code = $1", [code], db);
  const row = result.rows[0];
  return row ? { body: row.body, isEnabled: row.is_enabled } : null;
}

export async function businessName(db?: Queryable): Promise<string> {
  const result = await query<{ business_name: string }>("SELECT business_name FROM business_settings WHERE id = 1", [], db);
  return result.rows[0]?.business_name || "Tu Rotisería";
}

/**
 * Conversación existente del cliente con ese número (la más reciente). Caso real: el cliente escribía desde un
 * contacto "@lid" vinculado a mano y el aviso abrió un segundo chat con el JID del teléfono.
 */
export async function findCustomerConversation(customerId: number, phoneE164: string, db?: Queryable): Promise<{ id: number; jid: string } | null> {
  const result = await query<{ id: string; wa_jid: string }>(
    `SELECT id, wa_jid FROM conversations
      WHERE customer_id = $1 AND phone_e164 = $2
      ORDER BY last_message_at DESC NULLS LAST, id DESC LIMIT 1`,
    [customerId, phoneE164],
    db,
  );
  const row = result.rows[0];
  return row ? { id: Number(row.id), jid: row.wa_jid } : null;
}

/** Crea el mensaje saliente y su envío en cola. Devuelve false si ya existía (clave idempotente). */
export async function enqueueNotification(
  input: { conversationId: number; toJid: string; body: string; templateCode: string; orderId: number; idempotencyKey: string },
  db: Queryable,
): Promise<boolean> {
  const exists = await query("SELECT 1 FROM outbound_messages WHERE idempotency_key = $1", [input.idempotencyKey], db);
  if ((exists.rowCount ?? 0) > 0) return false;
  const message = await query<{ id: string }>(
    `INSERT INTO messages (conversation_id, direction, type, body, send_status, source)
     VALUES ($1, 'OUT', 'TEXT', $2, 'PENDING', 'NOTIFICATION') RETURNING id`,
    [input.conversationId, input.body],
    db,
  );
  const inserted = await query(
    `INSERT INTO outbound_messages (idempotency_key, message_id, conversation_id, to_jid, body, kind, template_code, order_id)
     VALUES ($1, $2, $3, $4, $5, 'NOTIFICATION', $6, $7)
     ON CONFLICT (idempotency_key) DO NOTHING`,
    [input.idempotencyKey, message.rows[0]!.id, input.conversationId, input.toJid, input.body, input.templateCode, input.orderId],
    db,
  );
  // Carrera improbable (un solo bot): si otro insertó la misma clave, se deshace todo con la transacción.
  if ((inserted.rowCount ?? 0) === 0) throw new Error("DUPLICATE_NOTIFICATION");
  return true;
}
