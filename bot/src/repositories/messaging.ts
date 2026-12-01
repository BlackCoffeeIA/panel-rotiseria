import { query, type Queryable } from "../db.js";
import type { MessageType, ProviderState, ReceiptStatus } from "../whatsapp/provider.js";

// ───────────── Conversaciones y mensajes ─────────────

/**
 * Crea u obtiene la conversación del JID. El número solo se completa si WhatsApp lo informa
 * (nunca se deduce para un "@lid"). El nombre de perfil se actualiza si llega uno nuevo.
 */
export async function upsertConversation(
  input: { jid: string; phoneE164: string | null; profileName: string | null },
  db: Queryable,
): Promise<{ id: number; customerId: number | null; phoneE164: string | null }> {
  const result = await query<{ id: string; customer_id: string | null; phone_e164: string | null }>(
    `INSERT INTO conversations (wa_jid, phone_e164, profile_name) VALUES ($1, $2, $3)
     ON CONFLICT (wa_jid) DO UPDATE
        SET profile_name = coalesce(EXCLUDED.profile_name, conversations.profile_name),
            phone_e164   = coalesce(conversations.phone_e164, EXCLUDED.phone_e164)
     RETURNING id, customer_id, phone_e164`,
    [input.jid, input.phoneE164, input.profileName],
    db,
  );
  const row = result.rows[0]!;
  return { id: Number(row.id), customerId: row.customer_id ? Number(row.customer_id) : null, phoneE164: row.phone_e164 };
}

/** Vincula la conversación al cliente con ese teléfono, si existe y todavía no estaba vinculada. */
export async function linkCustomerByPhone(conversationId: number, phoneE164: string, db: Queryable): Promise<void> {
  await query(
    `UPDATE conversations c SET customer_id = cu.id, version = c.version + 1
       FROM customers cu
      WHERE c.id = $1 AND c.customer_id IS NULL AND cu.phone_e164 = $2`,
    [conversationId, phoneE164],
    db,
  );
}

export async function insertMessage(
  input: {
    conversationId: number;
    externalId: string | null;
    direction: "IN" | "OUT";
    type: MessageType;
    body: string;
    sendStatus: "PENDING" | "SENT" | null;
    source: "CUSTOMER" | "PHONE" | "NOTIFICATION";
    waTimestamp: Date | null;
  },
  db: Queryable,
): Promise<number | null> {
  const result = await query<{ id: string }>(
    `INSERT INTO messages (conversation_id, external_id, direction, type, body, send_status, source, wa_timestamp)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (external_id) DO NOTHING
     RETURNING id`,
    [input.conversationId, input.externalId, input.direction, input.type, input.body, input.sendStatus, input.source, input.waTimestamp],
    db,
  );
  return result.rows[0] ? Number(result.rows[0].id) : null;
}

export async function touchConversation(
  conversationId: number,
  input: { preview: string; direction: "IN" | "OUT"; incrementUnread: boolean },
  db: Queryable,
): Promise<void> {
  await query(
    `UPDATE conversations
        SET last_message_at = now(), last_message_preview = left($2, 200), last_message_direction = $3,
            unread_count = unread_count + CASE WHEN $4::boolean THEN 1 ELSE 0 END
      WHERE id = $1`,
    [conversationId, input.preview, input.direction, input.incrementUnread],
    db,
  );
}

const RANK_SQL = (column: string) => `CASE ${column} WHEN 'SENT' THEN 1 WHEN 'DELIVERED' THEN 2 WHEN 'READ' THEN 3 ELSE 0 END`;

/**
 * Acuse del proveedor: el estado solo avanza (SENT → DELIVERED → READ). Si el envío estaba "incierto"
 * o pendiente, el acuse demuestra que salió y se resuelve solo.
 */
export async function applyReceipt(externalId: string, status: ReceiptStatus, db: Queryable): Promise<boolean> {
  const result = await query(
    `UPDATE messages SET send_status = $2, error = NULL
      WHERE external_id = $1 AND direction = 'OUT' AND ${RANK_SQL("send_status")} < ${RANK_SQL("$2::text")}`,
    [externalId, status],
    db,
  );
  await query(
    `UPDATE outbound_messages SET status = 'SENT', sent_at = coalesce(sent_at, now()), last_error = NULL
      WHERE provider_message_id = $1 AND status IN ('SENDING', 'UNCERTAIN', 'FAILED', 'PENDING', 'DEAD')`,
    [externalId],
    db,
  );
  return (result.rowCount ?? 0) > 0;
}

// ───────────── Cola de envíos ─────────────

export interface OutboundJob {
  id: number;
  messageId: number;
  conversationId: number;
  toJid: string;
  body: string;
  kind: "MANUAL" | "NOTIFICATION";
  attempts: number;
  maxAttempts: number;
  providerMessageId: string;
  /**
   * Número conocido del destinatario aunque el JID sea "@lid": el de la conversación o el del cliente que una persona
   * vinculó. Solo se usa para la lista de permitidos de desarrollo; el envío va siempre al JID.
   */
  knownPhoneE164: string | null;
}

/**
 * Toma el próximo envío vencido y lo marca SENDING (con el ID de WhatsApp generado ANTES de enviar).
 * Un solo envío a la vez: la espera "escribiendo…" separa los mensajes.
 */
export async function claimNextOutbound(newMessageId: () => string, db: Queryable): Promise<OutboundJob | null> {
  const result = await query<{
    id: string;
    message_id: string;
    conversation_id: string;
    to_jid: string;
    body: string;
    kind: "MANUAL" | "NOTIFICATION";
    attempts: number;
    max_attempts: number;
    provider_message_id: string;
    known_phone: string | null;
  }>(
    `UPDATE outbound_messages o
        SET status = 'SENDING', attempts = o.attempts + 1, sending_started_at = now(),
            provider_message_id = coalesce(o.provider_message_id, $1)
      WHERE o.id = (SELECT id FROM outbound_messages
                     WHERE status IN ('PENDING', 'FAILED') AND available_at <= now()
                     ORDER BY available_at, id
                     FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING o.id, o.message_id, o.conversation_id, o.to_jid, o.body, o.kind, o.attempts, o.max_attempts, o.provider_message_id,
                (SELECT coalesce(c.phone_e164, cu.phone_e164) FROM conversations c LEFT JOIN customers cu ON cu.id = c.customer_id
                  WHERE c.id = o.conversation_id) AS known_phone`,
    [newMessageId()],
    db,
  );
  const row = result.rows[0];
  if (!row) return null;
  await query("UPDATE messages SET external_id = $2 WHERE id = $1 AND external_id IS NULL", [row.message_id, row.provider_message_id], db);
  return {
    id: Number(row.id),
    messageId: Number(row.message_id),
    conversationId: Number(row.conversation_id),
    toJid: row.to_jid,
    body: row.body,
    kind: row.kind,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    providerMessageId: row.provider_message_id,
    knownPhoneE164: row.known_phone,
  };
}

/** Hay algún envío vencido (para no tomar el lock si no hace falta). */
export async function hasDueOutbound(db?: Queryable): Promise<boolean> {
  const result = await query("SELECT 1 FROM outbound_messages WHERE status IN ('PENDING', 'FAILED') AND available_at <= now() LIMIT 1", [], db);
  return (result.rowCount ?? 0) > 0;
}

export async function updateOutboundJid(id: number, toJid: string, db: Queryable): Promise<void> {
  await query("UPDATE outbound_messages SET to_jid = $2 WHERE id = $1", [id, toJid], db);
}

export async function markOutboundSent(job: OutboundJob, db: Queryable): Promise<void> {
  await query("UPDATE outbound_messages SET status = 'SENT', sent_at = now(), last_error = NULL WHERE id = $1 AND status = 'SENDING'", [job.id], db);
  await query(`UPDATE messages SET send_status = 'SENT', error = NULL WHERE id = $1 AND send_status IN ('PENDING', 'FAILED', 'UNCERTAIN')`, [job.messageId], db);
}

export async function markOutboundRetry(job: OutboundJob, error: string, delayMs: number, db: Queryable): Promise<void> {
  await query(
    `UPDATE outbound_messages SET status = 'FAILED', last_error = $2, available_at = now() + make_interval(secs => $3::double precision / 1000)
      WHERE id = $1`,
    [job.id, error, delayMs],
    db,
  );
  await query("UPDATE messages SET error = $2 WHERE id = $1", [job.messageId, `Reintentando: ${error}`.slice(0, 500)], db);
}

export async function markOutboundFinal(job: OutboundJob, status: "DEAD" | "UNCERTAIN" | "SKIPPED", error: string, db: Queryable): Promise<void> {
  await query("UPDATE outbound_messages SET status = $2, last_error = $3 WHERE id = $1", [job.id, status, error], db);
  await query("UPDATE messages SET send_status = $2, error = $3 WHERE id = $1", [job.messageId, status === "UNCERTAIN" ? "UNCERTAIN" : "FAILED", error.slice(0, 500)], db);
}

/** Al arrancar: lo que quedó SENDING (el bot se cortó en pleno envío) pasa a UNCERTAIN; no se reenvía solo. */
export async function recoverInterruptedSends(db?: Queryable): Promise<number> {
  const result = await query<{ message_id: string }>(
    `UPDATE outbound_messages SET status = 'UNCERTAIN', last_error = 'El bot se detuvo durante el envío: puede haber salido.'
      WHERE status = 'SENDING' RETURNING message_id`,
    [],
    db,
  );
  const ids = result.rows.map((row) => row.message_id);
  if (ids.length > 0) {
    await query(
      `UPDATE messages SET send_status = 'UNCERTAIN', error = 'El bot se detuvo durante el envío: puede haber salido.'
        WHERE id = ANY($1::bigint[]) AND send_status = 'PENDING'`,
      [ids],
      db,
    );
  }
  return ids.length;
}

// ───────────── Estado de la conexión ─────────────

export async function saveConnectionState(state: ProviderState, db?: Queryable): Promise<void> {
  await query(
    `UPDATE whatsapp_connection_state
        SET status = $1, phone_e164 = $2, qr = $3,
            qr_updated_at = CASE WHEN $3::text IS NULL THEN NULL ELSE now() END,
            last_error = left($4, 500),
            connected_at = CASE WHEN $1 = 'CONNECTED' AND status <> 'CONNECTED' THEN now()
                                WHEN $1 = 'CONNECTED' THEN connected_at ELSE NULL END
      WHERE id = 1`,
    [state.status, state.phoneE164, state.status === "QR_PENDING" ? state.qr : null, state.lastError],
    db,
  );
}

export async function heartbeat(db?: Queryable): Promise<void> {
  await query("UPDATE whatsapp_connection_state SET bot_heartbeat_at = now() WHERE id = 1", [], db);
}

/** Toma (y limpia) la orden pendiente del panel. */
export async function takeRequestedAction(db?: Queryable): Promise<"LOGOUT" | "RECONNECT" | null> {
  const result = await query<{ action: "LOGOUT" | "RECONNECT" }>(
    `UPDATE whatsapp_connection_state s SET requested_action = NULL, requested_at = NULL, requested_by = NULL
       FROM (SELECT requested_action AS action FROM whatsapp_connection_state WHERE id = 1 FOR UPDATE) prev
      WHERE s.id = 1 AND prev.action IS NOT NULL
      RETURNING prev.action`,
    [],
    db,
  );
  return result.rows[0]?.action ?? null;
}
