import "server-only";
import { query, type Queryable } from "@/lib/db/pool";
import { BOT_HEARTBEAT_STALE_MS, type SendStatus, type WhatsAppConnection } from "@/lib/chat-display";
import type { OrderStatus } from "@/lib/orders/status";

const iso = (value: Date | null) => (value ? new Date(value).toISOString() : null);

// ───────────── Conversaciones ─────────────

export interface ConversationListItem {
  id: number;
  waJid: string;
  phoneE164: string | null;
  profileName: string | null;
  customerId: number | null;
  customerName: string | null;
  mode: "AI" | "HUMAN";
  unreadCount: number;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  lastMessageDirection: "IN" | "OUT" | null;
  /** Hay envíos que necesitan atención (DEAD / UNCERTAIN). */
  hasProblems: boolean;
  /** La IA derivó la conversación a una persona y nadie la atendió todavía. */
  needsHuman: boolean;
  needsHumanReason: string | null;
}

interface ConversationRow {
  id: string;
  wa_jid: string;
  phone_e164: string | null;
  profile_name: string | null;
  customer_id: string | null;
  customer_name: string | null;
  mode: "AI" | "HUMAN";
  unread_count: number;
  last_message_at: Date | null;
  last_message_preview: string | null;
  last_message_direction: "IN" | "OUT" | null;
  has_problems: boolean;
  needs_human: boolean;
  needs_human_reason: string | null;
}

const CONVERSATION_COLUMNS = `
  c.id, c.wa_jid, c.phone_e164, c.profile_name, c.customer_id, cu.full_name AS customer_name, c.mode, c.unread_count,
  c.last_message_at, c.last_message_preview, c.last_message_direction, c.needs_human, c.needs_human_reason,
  EXISTS (SELECT 1 FROM outbound_messages o WHERE o.conversation_id = c.id AND o.status IN ('DEAD', 'UNCERTAIN')) AS has_problems`;

const toListItem = (row: ConversationRow): ConversationListItem => ({
  id: Number(row.id),
  waJid: row.wa_jid,
  phoneE164: row.phone_e164,
  profileName: row.profile_name,
  customerId: row.customer_id ? Number(row.customer_id) : null,
  customerName: row.customer_name,
  mode: row.mode,
  unreadCount: row.unread_count,
  lastMessageAt: iso(row.last_message_at),
  lastMessagePreview: row.last_message_preview,
  lastMessageDirection: row.last_message_direction,
  hasProblems: row.has_problems,
  needsHuman: row.needs_human,
  needsHumanReason: row.needs_human_reason,
});

const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

/** Bandeja: conversaciones más recientes primero. Búsqueda por nombre (cliente o perfil), teléfono o "Contacto #N". */
export async function listConversations(
  filters: { q?: string | null; unreadOnly?: boolean; needsHumanOnly?: boolean },
  limit: number,
  db?: Queryable,
): Promise<ConversationListItem[]> {
  const values: unknown[] = [];
  const where: string[] = [];
  if (filters.unreadOnly) where.push("c.unread_count > 0");
  if (filters.needsHumanOnly) where.push("c.needs_human");
  const q = filters.q?.trim();
  if (q) {
    values.push(likePattern(q));
    const conditions = [`cu.full_name ILIKE $${values.length}`, `c.profile_name ILIKE $${values.length}`];
    const digits = q.replace(/\D/g, "");
    if (digits.length >= 3) {
      values.push(`%${digits}%`);
      conditions.push(`c.phone_e164 LIKE $${values.length}`);
    }
    if (digits.length > 0 && digits.length <= 12) {
      values.push(Number(digits));
      conditions.push(`c.id = $${values.length}`);
    }
    where.push(`(${conditions.join(" OR ")})`);
  }
  values.push(limit);
  const result = await query<ConversationRow>(
    `SELECT ${CONVERSATION_COLUMNS}
       FROM conversations c LEFT JOIN customers cu ON cu.id = c.customer_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY c.needs_human DESC, c.last_message_at DESC NULLS LAST, c.id DESC
      LIMIT $${values.length}`,
    values,
    db,
  );
  return result.rows.map(toListItem);
}

export interface ChatMessage {
  id: number;
  direction: "IN" | "OUT";
  type: string;
  body: string;
  sendStatus: SendStatus | null;
  source: "CUSTOMER" | "PANEL" | "NOTIFICATION" | "PHONE" | "BOT";
  authorName: string | null;
  error: string | null;
  /** Estado de la cola de envío (solo salientes del panel o avisos). */
  outboundStatus: string | null;
  createdAt: string;
}

export interface ConversationDetail extends ConversationListItem {
  customerPhone: string | null;
  order: { id: number; number: number; status: OrderStatus } | null;
  version: number;
  messages: ChatMessage[];
}

const MESSAGES_LIMIT = 200;

export async function findConversation(id: number, db?: Queryable): Promise<ConversationDetail | null> {
  const result = await query<ConversationRow & { customer_phone: string | null; order_id: string | null; order_number: string | null; order_status: OrderStatus | null; version: number }>(
    `SELECT ${CONVERSATION_COLUMNS}, cu.phone_e164 AS customer_phone, c.version,
            o.id AS order_id, o.number AS order_number, o.status AS order_status
       FROM conversations c
       LEFT JOIN customers cu ON cu.id = c.customer_id
       LEFT JOIN orders o ON o.id = c.order_id
      WHERE c.id = $1`,
    [id],
    db,
  );
  const row = result.rows[0];
  if (!row) return null;
  // Los últimos N mensajes, en orden cronológico.
  const messages = await query<{
    id: string;
    direction: "IN" | "OUT";
    type: string;
    body: string;
    send_status: SendStatus | null;
    source: ChatMessage["source"];
    author_name: string | null;
    error: string | null;
    outbound_status: string | null;
    created_at: Date;
  }>(
    `SELECT * FROM (
       SELECT m.id, m.direction, m.type, m.body, m.send_status, m.source, u.display_name AS author_name, m.error,
              ob.status AS outbound_status, coalesce(m.wa_timestamp, m.created_at) AS created_at
         FROM messages m
         LEFT JOIN users u ON u.id = m.author_user_id
         LEFT JOIN outbound_messages ob ON ob.message_id = m.id
        WHERE m.conversation_id = $1
        ORDER BY m.id DESC
        LIMIT $2
     ) recent ORDER BY id`,
    [id, MESSAGES_LIMIT],
    db,
  );
  return {
    ...toListItem(row),
    customerPhone: row.customer_phone,
    order: row.order_id ? { id: Number(row.order_id), number: Number(row.order_number), status: row.order_status! } : null,
    version: row.version,
    messages: messages.rows.map((m) => ({
      id: Number(m.id),
      direction: m.direction,
      type: m.type,
      body: m.body,
      sendStatus: m.send_status,
      source: m.source,
      authorName: m.author_name,
      error: m.error,
      outboundStatus: m.outbound_status,
      createdAt: new Date(m.created_at).toISOString(),
    })),
  };
}

export async function lockConversation(id: number, db: Queryable): Promise<{ id: number; waJid: string; mode: "AI" | "HUMAN" } | null> {
  const result = await query<{ id: string; wa_jid: string; mode: "AI" | "HUMAN" }>("SELECT id, wa_jid, mode FROM conversations WHERE id = $1 FOR UPDATE", [id], db);
  return result.rows[0] ? { id: Number(result.rows[0].id), waJid: result.rows[0].wa_jid, mode: result.rows[0].mode } : null;
}

/** Datos de identidad para un pedido del bot: cliente vinculado o número visible de WhatsApp. */
export async function lockConversationForOrder(id: number, db: Queryable): Promise<{ customerId: number | null; phoneE164: string | null } | null> {
  const result = await query<{ customer_id: string | null; phone_e164: string | null }>(
    "SELECT customer_id, phone_e164 FROM conversations WHERE id = $1 FOR UPDATE",
    [id],
    db,
  );
  const row = result.rows[0];
  return row ? { customerId: row.customer_id ? Number(row.customer_id) : null, phoneE164: row.phone_e164 } : null;
}

export async function linkConversationToOrder(id: number, customerId: number, orderId: number, db: Queryable): Promise<void> {
  await query(
    "UPDATE conversations SET customer_id = coalesce(customer_id, $2), order_id = $3, version = version + 1 WHERE id = $1",
    [id, customerId, orderId],
    db,
  );
}

/**
 * Modo IA/HUMANO. Al pasar a IA no se responden mensajes anteriores (se marca el último como ya considerado) y se
 * limpia "necesita atención"; al pasar a HUMANO la IA queda en silencio en esa conversación.
 */
export async function setConversationMode(id: number, mode: "AI" | "HUMAN", db: Queryable): Promise<number> {
  const result = await query<{ version: number }>(
    `UPDATE conversations
        SET mode = $2,
            needs_human = CASE WHEN $2 = 'AI' THEN false ELSE needs_human END,
            needs_human_reason = CASE WHEN $2 = 'AI' THEN NULL ELSE needs_human_reason END,
            ai_last_message_id = CASE WHEN $2 = 'AI' THEN (SELECT max(id) FROM messages WHERE conversation_id = $1) ELSE ai_last_message_id END,
            version = version + 1
      WHERE id = $1
      RETURNING version`,
    [id, mode],
    db,
  );
  return result.rows[0]!.version;
}

/** Una persona atendió la conversación: se quita la marca "necesita atención". */
export async function clearNeedsHuman(id: number, db: Queryable): Promise<void> {
  await query("UPDATE conversations SET needs_human = false, needs_human_reason = NULL WHERE id = $1 AND needs_human", [id], db);
}

export async function findMessageByRequestId(key: string, db: Queryable): Promise<{ id: number; conversationId: number } | null> {
  const result = await query<{ id: string; conversation_id: string }>("SELECT id, conversation_id FROM messages WHERE client_request_id = $1", [key], db);
  return result.rows[0] ? { id: Number(result.rows[0].id), conversationId: Number(result.rows[0].conversation_id) } : null;
}

export async function insertPanelMessage(
  input: { conversationId: number; body: string; authorUserId: number; clientRequestId: string },
  db: Queryable,
): Promise<number> {
  const result = await query<{ id: string }>(
    `INSERT INTO messages (conversation_id, direction, type, body, send_status, source, author_user_id, client_request_id)
     VALUES ($1, 'OUT', 'TEXT', $2, 'PENDING', 'PANEL', $3, $4) RETURNING id`,
    [input.conversationId, input.body, input.authorUserId, input.clientRequestId],
    db,
  );
  return Number(result.rows[0]!.id);
}

export async function insertOutbound(
  input: { messageId: number; conversationId: number; toJid: string; body: string },
  db: Queryable,
): Promise<number> {
  const result = await query<{ id: string }>(
    `INSERT INTO outbound_messages (idempotency_key, message_id, conversation_id, to_jid, body, kind)
     VALUES ($1, $2, $3, $4, $5, 'MANUAL') RETURNING id`,
    [`msg:${input.messageId}`, input.messageId, input.conversationId, input.toJid, input.body],
    db,
  );
  return Number(result.rows[0]!.id);
}

/** Responder implica haber leído: se ponen en cero los no leídos. */
export async function touchAfterReply(conversationId: number, preview: string, db: Queryable): Promise<void> {
  await query(
    `UPDATE conversations SET last_message_at = now(), last_message_preview = left($2, 200), last_message_direction = 'OUT', unread_count = 0
      WHERE id = $1`,
    [conversationId, preview],
    db,
  );
}

export async function markConversationRead(id: number, db?: Queryable): Promise<boolean> {
  const result = await query("UPDATE conversations SET unread_count = 0 WHERE id = $1 AND unread_count > 0", [id], db);
  return (result.rowCount ?? 0) > 0;
}

export async function updateConversationLinks(id: number, links: { customerId?: number | null; orderId?: number | null }, db: Queryable): Promise<number> {
  const sets: string[] = [];
  const values: unknown[] = [id];
  if (links.customerId !== undefined) {
    values.push(links.customerId);
    sets.push(`customer_id = $${values.length}`);
  }
  if (links.orderId !== undefined) {
    values.push(links.orderId);
    sets.push(`order_id = $${values.length}`);
  }
  const result = await query<{ version: number }>(
    `UPDATE conversations SET ${[...sets, "version = version + 1"].join(", ")} WHERE id = $1 RETURNING version`,
    values,
    db,
  );
  return result.rows[0]!.version;
}

/** Cliente y pedido a vincular existen (un valor null/ausente cuenta como válido). */
export async function linkTargetsExist(links: { customerId?: number | null; orderId?: number | null }, db: Queryable): Promise<{ customer: boolean; order: boolean }> {
  const result = await query<{ customer_ok: boolean; order_ok: boolean }>(
    `SELECT ($1::bigint IS NULL OR EXISTS (SELECT 1 FROM customers WHERE id = $1)) AS customer_ok,
            ($2::bigint IS NULL OR EXISTS (SELECT 1 FROM orders WHERE id = $2)) AS order_ok`,
    [links.customerId ?? null, links.orderId ?? null],
    db,
  );
  return { customer: result.rows[0]!.customer_ok, order: result.rows[0]!.order_ok };
}

// ───────────── Cola de envíos ─────────────

export async function lockOutboundByMessage(
  messageId: number,
  db: Queryable,
): Promise<{ id: number; status: string; conversationId: number } | null> {
  const result = await query<{ id: string; status: string; conversation_id: string }>(
    "SELECT id, status, conversation_id FROM outbound_messages WHERE message_id = $1 FOR UPDATE",
    [messageId],
    db,
  );
  const row = result.rows[0];
  return row ? { id: Number(row.id), status: row.status, conversationId: Number(row.conversation_id) } : null;
}

/** Vuelve a poner en cola un envío fallido o incierto (reinicia intentos). Conserva el mismo ID de WhatsApp. */
export async function requeueOutbound(outboundId: number, messageId: number, db: Queryable): Promise<void> {
  await query(
    "UPDATE outbound_messages SET status = 'PENDING', attempts = 0, available_at = now(), last_error = NULL WHERE id = $1",
    [outboundId],
    db,
  );
  await query("UPDATE messages SET send_status = 'PENDING', error = NULL WHERE id = $1", [messageId], db);
}

export async function cancelOutbound(outboundId: number, messageId: number, reason: string, db: Queryable): Promise<void> {
  await query("UPDATE outbound_messages SET status = 'CANCELLED', last_error = $2 WHERE id = $1", [outboundId, reason], db);
  await query("UPDATE messages SET send_status = 'FAILED', error = $2 WHERE id = $1 AND send_status IN ('PENDING', 'FAILED', 'UNCERTAIN')", [messageId, reason], db);
}

// ───────────── Estado de WhatsApp ─────────────

export interface WhatsAppStatus {
  connection: WhatsAppConnection;
  phoneE164: string | null;
  botAlive: boolean;
  botLastSeenAt: string | null;
  lastError: string | null;
  connectedAt: string | null;
  hasQr: boolean;
  /** Cambia cada vez que WhatsApp genera un QR nuevo (la UI vuelve a pedir la imagen). */
  qrUpdatedAt: string | null;
  pendingAction: "LOGOUT" | "RECONNECT" | null;
  queue: { pending: number; problems: number };
}

export async function getWhatsAppStatus(db?: Queryable): Promise<WhatsAppStatus> {
  const result = await query<{
    status: WhatsAppConnection;
    phone_e164: string | null;
    bot_heartbeat_at: Date | null;
    alive: boolean;
    last_error: string | null;
    connected_at: Date | null;
    has_qr: boolean;
    qr_updated_at: Date | null;
    requested_action: "LOGOUT" | "RECONNECT" | null;
    pending: string;
    problems: string;
  }>(
    `SELECT s.status, s.phone_e164, s.bot_heartbeat_at, coalesce(s.bot_heartbeat_at > now() - make_interval(secs => $1), false) AS alive,
            s.last_error, s.connected_at, s.qr IS NOT NULL AS has_qr, s.qr_updated_at, s.requested_action,
            (SELECT count(*) FROM outbound_messages WHERE status IN ('PENDING', 'FAILED', 'SENDING')) AS pending,
            (SELECT count(*) FROM outbound_messages WHERE status IN ('DEAD', 'UNCERTAIN')) AS problems
       FROM whatsapp_connection_state s WHERE s.id = 1`,
    [BOT_HEARTBEAT_STALE_MS / 1000],
    db,
  );
  const row = result.rows[0]!;
  // Sin señal de vida, el estado guardado puede estar viejo: se informa desconectado.
  const connection = row.alive ? row.status : "DISCONNECTED";
  return {
    connection,
    phoneE164: row.alive ? row.phone_e164 : null,
    botAlive: row.alive,
    botLastSeenAt: iso(row.bot_heartbeat_at),
    lastError: row.last_error,
    connectedAt: iso(row.connected_at),
    hasQr: row.alive && row.has_qr,
    qrUpdatedAt: row.alive && row.has_qr ? iso(row.qr_updated_at) : null,
    pendingAction: row.requested_action,
    queue: { pending: Number(row.pending), problems: Number(row.problems) },
  };
}

export async function getQr(db?: Queryable): Promise<{ qr: string | null; updatedAt: string | null }> {
  const result = await query<{ qr: string | null; qr_updated_at: Date | null }>(
    `SELECT qr, qr_updated_at FROM whatsapp_connection_state
      WHERE id = 1 AND status = 'QR_PENDING' AND bot_heartbeat_at > now() - make_interval(secs => $1)`,
    [BOT_HEARTBEAT_STALE_MS / 1000],
    db,
  );
  return { qr: result.rows[0]?.qr ?? null, updatedAt: iso(result.rows[0]?.qr_updated_at ?? null) };
}

export async function requestWhatsAppAction(action: "LOGOUT" | "RECONNECT", userId: number, db: Queryable): Promise<void> {
  await query("UPDATE whatsapp_connection_state SET requested_action = $1, requested_at = now(), requested_by = $2 WHERE id = 1", [action, userId], db);
}

export interface SendProblem {
  messageId: number;
  conversationId: number;
  status: "DEAD" | "UNCERTAIN";
  kind: "MANUAL" | "NOTIFICATION";
  bodyPreview: string;
  lastError: string | null;
  orderNumber: number | null;
  contact: { id: number; customerName: string | null; profileName: string | null; phoneE164: string | null };
  updatedAt: string;
}

/** Envíos que necesitan decisión humana (sin más reintentos o con resultado incierto). */
export async function listSendProblems(limit: number, db?: Queryable): Promise<SendProblem[]> {
  const result = await query<{
    message_id: string;
    conversation_id: string;
    status: "DEAD" | "UNCERTAIN";
    kind: "MANUAL" | "NOTIFICATION";
    body: string;
    last_error: string | null;
    order_number: string | null;
    customer_name: string | null;
    profile_name: string | null;
    phone_e164: string | null;
    updated_at: Date;
  }>(
    `SELECT o.message_id, o.conversation_id, o.status, o.kind, left(o.body, 120) AS body, o.last_error, ord.number AS order_number,
            cu.full_name AS customer_name, c.profile_name, c.phone_e164, o.updated_at
       FROM outbound_messages o
       JOIN conversations c ON c.id = o.conversation_id
       LEFT JOIN customers cu ON cu.id = c.customer_id
       LEFT JOIN orders ord ON ord.id = o.order_id
      WHERE o.status IN ('DEAD', 'UNCERTAIN')
      ORDER BY o.updated_at DESC
      LIMIT $1`,
    [limit],
    db,
  );
  return result.rows.map((row) => ({
    messageId: Number(row.message_id),
    conversationId: Number(row.conversation_id),
    status: row.status,
    kind: row.kind,
    bodyPreview: row.body,
    lastError: row.last_error,
    orderNumber: row.order_number ? Number(row.order_number) : null,
    contact: { id: Number(row.conversation_id), customerName: row.customer_name, profileName: row.profile_name, phoneE164: row.phone_e164 },
    updatedAt: new Date(row.updated_at).toISOString(),
  }));
}
