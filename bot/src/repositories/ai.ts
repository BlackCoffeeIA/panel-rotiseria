import { query, type Queryable } from "../db.js";

/** Inicio del día de hoy en hora argentina (el límite de gasto es diario). */
const TODAY_AR = "date_trunc('day', now() AT TIME ZONE 'America/Argentina/Buenos_Aires') AT TIME ZONE 'America/Argentina/Buenos_Aires'";

export async function reportAiStatus(input: { model: string | null; ready: boolean; issue: string | null }, db?: Queryable): Promise<void> {
  await query("UPDATE ai_settings SET bot_model = $1, bot_ai_ready = $2, bot_ai_issue = left($3, 300), bot_reported_at = now() WHERE id = 1", [
    input.model,
    input.ready,
    input.issue,
  ], db);
}

/** Interruptor del panel, límite y gasto de hoy. */
export async function getAiBudget(db?: Queryable): Promise<{ enabled: boolean; budgetMicros: number; spentMicros: number }> {
  const result = await query<{ enabled: boolean; daily_budget_micros: string; spent: string }>(
    `SELECT s.enabled, s.daily_budget_micros,
            (SELECT coalesce(sum(cost_micros), 0) FROM ai_runs WHERE created_at >= ${TODAY_AR}) AS spent
       FROM ai_settings s WHERE s.id = 1`,
    [],
    db,
  );
  const row = result.rows[0]!;
  return { enabled: row.enabled, budgetMicros: Number(row.daily_budget_micros), spentMicros: Number(row.spent) };
}

export async function repliesToday(conversationId: number, db?: Queryable): Promise<number> {
  const result = await query<{ count: string }>(
    `SELECT count(*) FROM ai_runs WHERE conversation_id = $1 AND kind = 'REPLY' AND outcome = 'REPLIED' AND created_at >= ${TODAY_AR}`,
    [conversationId],
    db,
  );
  return Number(result.rows[0]!.count);
}

export async function insertAiRun(
  input: {
    conversationId: number;
    kind: "REPLY" | "TRANSCRIPTION";
    triggerMessageId: number | null;
    model: string;
    outcome: "REPLIED" | "HANDOFF" | "BLOCKED" | "ERROR" | "TRANSCRIBED";
    inputTokens?: number;
    outputTokens?: number;
    audioSeconds?: number;
    costMicros: number;
    toolCalls?: number;
    durationMs: number;
    detail?: string | null;
  },
  db?: Queryable,
): Promise<void> {
  await query(
    `INSERT INTO ai_runs (conversation_id, kind, trigger_message_id, model, outcome, input_tokens, output_tokens, audio_seconds,
                          cost_micros, tool_calls, duration_ms, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, left($12, 300))`,
    [
      input.conversationId,
      input.kind,
      input.triggerMessageId,
      input.model.slice(0, 100),
      input.outcome,
      input.inputTokens ?? 0,
      input.outputTokens ?? 0,
      input.audioSeconds ?? 0,
      Math.max(0, Math.round(input.costMicros)),
      input.toolCalls ?? 0,
      Math.max(0, Math.round(input.durationMs)),
      input.detail ?? null,
    ],
    db,
  );
}

// ───────────── Conversación para la IA ─────────────

export interface AiConversation {
  id: number;
  waJid: string;
  mode: "AI" | "HUMAN";
  needsHuman: boolean;
  aiLastMessageId: number | null;
  phoneE164: string | null;
  customerId: number | null;
  customerName: string | null;
  customerPhone: string | null;
  profileName: string | null;
}

export async function findAiConversation(id: number, db?: Queryable): Promise<AiConversation | null> {
  const result = await query<{
    id: string;
    wa_jid: string;
    mode: "AI" | "HUMAN";
    needs_human: boolean;
    ai_last_message_id: string | null;
    phone_e164: string | null;
    customer_id: string | null;
    customer_name: string | null;
    customer_phone: string | null;
    profile_name: string | null;
  }>(
    `SELECT c.id, c.wa_jid, c.mode, c.needs_human, c.ai_last_message_id, c.phone_e164, c.customer_id, c.profile_name,
            cu.full_name AS customer_name, cu.phone_e164 AS customer_phone
       FROM conversations c LEFT JOIN customers cu ON cu.id = c.customer_id
      WHERE c.id = $1`,
    [id],
    db,
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: Number(row.id),
    waJid: row.wa_jid,
    mode: row.mode,
    needsHuman: row.needs_human,
    aiLastMessageId: row.ai_last_message_id ? Number(row.ai_last_message_id) : null,
    phoneE164: row.phone_e164,
    customerId: row.customer_id ? Number(row.customer_id) : null,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    profileName: row.profile_name,
  };
}

export interface HistoryMessage {
  id: number;
  direction: "IN" | "OUT";
  source: "CUSTOMER" | "PANEL" | "NOTIFICATION" | "PHONE" | "BOT";
  type: string;
  body: string;
  createdAt: Date;
}

/** Últimos mensajes en orden cronológico (contexto para el modelo). */
export async function recentMessages(conversationId: number, limit: number, db?: Queryable): Promise<HistoryMessage[]> {
  const result = await query<{ id: string; direction: "IN" | "OUT"; source: HistoryMessage["source"]; type: string; body: string; created_at: Date }>(
    `SELECT * FROM (
       SELECT id, direction, source, type, body, created_at FROM messages WHERE conversation_id = $1 ORDER BY id DESC LIMIT $2
     ) recent ORDER BY id`,
    [conversationId, limit],
    db,
  );
  return result.rows.map((row) => ({ id: Number(row.id), direction: row.direction, source: row.source, type: row.type, body: row.body, createdAt: new Date(row.created_at) }));
}

/** Marca hasta qué mensaje ya consideró la IA (no se vuelven a responder tras un reinicio). */
export async function markAiConsidered(conversationId: number, messageId: number, db?: Queryable): Promise<void> {
  await query("UPDATE conversations SET ai_last_message_id = greatest(coalesce(ai_last_message_id, 0), $2) WHERE id = $1", [conversationId, messageId], db);
}

/** Derivación a humano: la IA se calla en el chat y el panel lo muestra como "necesita atención". */
export async function handoffToHuman(conversationId: number, reason: string, db?: Queryable): Promise<void> {
  await query(
    `UPDATE conversations SET mode = 'HUMAN', needs_human = true, needs_human_reason = left($2, 200), needs_human_at = now(), version = version + 1
      WHERE id = $1`,
    [conversationId, reason],
    db,
  );
}

/** Marca "necesita atención" sin cambiar el modo (p. ej. audio largo en un chat ya atendido por personas). */
export async function flagNeedsHuman(conversationId: number, reason: string, db?: Queryable): Promise<void> {
  await query("UPDATE conversations SET needs_human = true, needs_human_reason = left($2, 200), needs_human_at = now() WHERE id = $1", [conversationId, reason], db);
}

/**
 * Respuesta de la IA a la cola de envíos (mismas reglas que todo saliente). Idempotente por mensaje disparador:
 * si el bot se reinicia a mitad de camino no responde dos veces lo mismo.
 */
export async function enqueueAiReply(input: { conversationId: number; toJid: string; body: string; triggerMessageId: number }, db: Queryable): Promise<boolean> {
  const message = await query<{ id: string }>(
    `INSERT INTO messages (conversation_id, direction, type, body, send_status, source)
     SELECT $1, 'OUT', 'TEXT', $2, 'PENDING', 'BOT'
      WHERE NOT EXISTS (SELECT 1 FROM outbound_messages WHERE idempotency_key = $3)
     RETURNING id`,
    [input.conversationId, input.body, `ai:${input.conversationId}:${input.triggerMessageId}`],
    db,
  );
  const messageId = message.rows[0]?.id;
  if (!messageId) return false;
  await query(
    `INSERT INTO outbound_messages (idempotency_key, message_id, conversation_id, to_jid, body, kind) VALUES ($1, $2, $3, $4, $5, 'AI')`,
    [`ai:${input.conversationId}:${input.triggerMessageId}`, messageId, input.conversationId, input.toJid, input.body],
    db,
  );
  await query(
    "UPDATE conversations SET last_message_at = now(), last_message_preview = left($2, 200), last_message_direction = 'OUT' WHERE id = $1",
    [input.conversationId, input.body],
    db,
  );
  return true;
}

/** Conversaciones en modo IA con mensajes recientes sin considerar (al arrancar el bot). */
export async function pendingAiConversations(maxAgeMinutes: number, db?: Queryable): Promise<number[]> {
  const result = await query<{ id: string }>(
    `SELECT DISTINCT c.id FROM conversations c JOIN messages m ON m.conversation_id = c.id
      WHERE c.mode = 'AI' AND NOT c.needs_human AND m.direction = 'IN' AND m.id > coalesce(c.ai_last_message_id, 0)
        AND m.created_at > now() - make_interval(mins => $1)`,
    [maxAgeMinutes],
    db,
  );
  return result.rows.map((row) => Number(row.id));
}

// ───────────── Cotizaciones ─────────────

export interface AiQuote {
  id: number;
  conversationId: number;
  orderInput: unknown;
  totalCents: number;
  summary: string;
  status: "OPEN" | "ORDERED" | "SUPERSEDED" | "EXPIRED";
  expiresAt: Date;
  createdAt: Date;
}

/** Nueva cotización: las anteriores abiertas de la conversación quedan reemplazadas. */
export async function insertQuote(input: { conversationId: number; orderInput: unknown; totalCents: number; summary: string; ttlMinutes: number }, db: Queryable): Promise<number> {
  await query("UPDATE ai_quotes SET status = 'SUPERSEDED' WHERE conversation_id = $1 AND status = 'OPEN'", [input.conversationId], db);
  const result = await query<{ id: string }>(
    `INSERT INTO ai_quotes (conversation_id, order_input, total_cents, summary, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5)) RETURNING id`,
    [input.conversationId, JSON.stringify(input.orderInput), input.totalCents, input.summary, input.ttlMinutes],
    db,
  );
  return Number(result.rows[0]!.id);
}

export async function findQuote(id: number, conversationId: number, db?: Queryable): Promise<AiQuote | null> {
  const result = await query<{ id: string; conversation_id: string; order_input: unknown; total_cents: string; summary: string; status: AiQuote["status"]; expires_at: Date; created_at: Date }>(
    "SELECT id, conversation_id, order_input, total_cents, summary, status, expires_at, created_at FROM ai_quotes WHERE id = $1 AND conversation_id = $2",
    [id, conversationId],
    db,
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: Number(row.id),
    conversationId: Number(row.conversation_id),
    orderInput: row.order_input,
    totalCents: Number(row.total_cents),
    summary: row.summary,
    status: row.status,
    expiresAt: new Date(row.expires_at),
    createdAt: new Date(row.created_at),
  };
}

/** Última cotización abierta de la conversación (al cotizar se reemplazan las anteriores: hay a lo sumo una). */
export async function findOpenQuote(conversationId: number, db?: Queryable): Promise<AiQuote | null> {
  const result = await query<{ id: string }>(
    "SELECT id FROM ai_quotes WHERE conversation_id = $1 AND status = 'OPEN' ORDER BY id DESC LIMIT 1",
    [conversationId],
    db,
  );
  const row = result.rows[0];
  return row ? findQuote(Number(row.id), conversationId, db) : null;
}

export async function setQuoteStatus(id: number, status: "ORDERED" | "SUPERSEDED" | "EXPIRED", orderId: number | null, db?: Queryable): Promise<void> {
  await query("UPDATE ai_quotes SET status = $2, order_id = $3 WHERE id = $1", [id, status, orderId], db);
}

/**
 * El cliente vio el resumen y respondió después: hay un mensaje de la IA con el total de la cotización, posterior a
 * ella, y un mensaje del cliente posterior a ese.
 */
/**
 * Mensajes del cliente posteriores a que el bot le mostró el resumen de esta cotización (con su total), o null si
 * todavía no se le mostró. Sirve para exigir un "sí" explícito antes de registrar el pedido.
 */
export async function quoteAnswers(quote: AiQuote, totalText: string, db?: Queryable): Promise<string[] | null> {
  const shown = await query<{ id: string }>(
    `SELECT id FROM messages
      WHERE conversation_id = $1 AND direction = 'OUT' AND source = 'BOT' AND created_at >= $2 AND strpos(body, $3) > 0
      ORDER BY id LIMIT 1`,
    [quote.conversationId, quote.createdAt, totalText],
    db,
  );
  const shownId = shown.rows[0]?.id;
  if (shownId === undefined) return null;
  const answers = await query<{ body: string }>(
    "SELECT body FROM messages WHERE conversation_id = $1 AND direction = 'IN' AND id > $2 ORDER BY id",
    [quote.conversationId, shownId],
    db,
  );
  return answers.rows.map((row) => row.body);
}

// ───────────── Audios ─────────────

export async function updateMessageBody(messageId: number, body: string, db?: Queryable): Promise<void> {
  await query("UPDATE messages SET body = left($2, 4096) WHERE id = $1", [messageId, body], db);
}
