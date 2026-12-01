import "server-only";
import { query, type Queryable } from "@/lib/db/pool";
import { NOTIFICATIONS_RETENTION_DAYS, type NotificationEntry, type NotificationItem, type NotificationKind, type NotificationSources } from "@/lib/notifications";

// Fuentes de la campanita (src/lib/notifications.ts). Cada consulta devuelve los más recientes y el total real.

const iso = (value: Date) => new Date(value).toISOString();
const TZ = "America/Argentina/Buenos_Aires";

type Source<K extends keyof NotificationSources> = NonNullable<NotificationSources[K]>;

/** Chats que la IA derivó a una persona y nadie atendió todavía. */
export async function needsHumanSource(limit: number, db?: Queryable): Promise<Source<"needsHuman">> {
  const result = await query<{
    id: string;
    customer_name: string | null;
    profile_name: string | null;
    phone_e164: string | null;
    reason: string | null;
    at: Date;
    total: string;
  }>(
    `SELECT c.id, cu.full_name AS customer_name, c.profile_name, c.phone_e164, c.needs_human_reason AS reason,
            coalesce(c.needs_human_at, c.last_message_at, c.created_at) AS at, count(*) OVER () AS total
       FROM conversations c LEFT JOIN customers cu ON cu.id = c.customer_id
      WHERE c.needs_human
      ORDER BY at DESC, c.id DESC
      LIMIT $1`,
    [limit],
    db,
  );
  return {
    total: Number(result.rows[0]?.total ?? 0),
    items: result.rows.map((row) => ({
      id: Number(row.id),
      customerName: row.customer_name,
      profileName: row.profile_name,
      phoneE164: row.phone_e164,
      reason: row.reason,
      at: iso(row.at),
    })),
  };
}

/** Pedidos que entraron por WhatsApp y siguen sin confirmar (NEW). */
export async function newWhatsAppOrdersSource(limit: number, db?: Queryable): Promise<Source<"newOrders">> {
  const result = await query<{ id: string; number: string; customer_name: string; total_cents: string; created_at: Date; total: string }>(
    `SELECT id, number, customer_name, total_cents, created_at, count(*) OVER () AS total
       FROM orders
      WHERE status = 'NEW' AND source = 'WHATSAPP'
      ORDER BY created_at DESC, id DESC
      LIMIT $1`,
    [limit],
    db,
  );
  return {
    total: Number(result.rows[0]?.total ?? 0),
    items: result.rows.map((row) => ({
      id: Number(row.id),
      number: Number(row.number),
      customerName: row.customer_name,
      totalCents: Number(row.total_cents),
      at: iso(row.created_at),
    })),
  };
}

/**
 * Pedidos por WhatsApp a pagar con transferencia que siguen sin cobrar (el bot ya le mandó los datos al cliente).
 * Se resuelve al registrar el cobro o al cancelar el pedido.
 */
export async function pendingTransfersSource(limit: number, db?: Queryable): Promise<Source<"transfers">> {
  const result = await query<{ id: string; number: string; customer_name: string; total_cents: string; created_at: Date; total: string }>(
    `SELECT id, number, customer_name, total_cents, created_at, count(*) OVER () AS total
       FROM orders
      WHERE source = 'WHATSAPP' AND payment_method_code = 'TRANSFER' AND payment_status = 'UNPAID' AND status <> 'CANCELLED'
      ORDER BY created_at DESC, id DESC
      LIMIT $1`,
    [limit],
    db,
  );
  return {
    total: Number(result.rows[0]?.total ?? 0),
    items: result.rows.map((row) => ({
      id: Number(row.id),
      number: Number(row.number),
      customerName: row.customer_name,
      totalCents: Number(row.total_cents),
      at: iso(row.created_at),
    })),
  };
}

/** Envíos que necesitan decisión humana: sin más reintentos (DEAD) o con resultado incierto (UNCERTAIN). */
export async function sendProblemsSource(limit: number, db?: Queryable): Promise<Source<"sendProblems">> {
  const result = await query<{
    message_id: string;
    conversation_id: string;
    status: "DEAD" | "UNCERTAIN";
    kind: "MANUAL" | "NOTIFICATION";
    order_number: string | null;
    customer_name: string | null;
    profile_name: string | null;
    phone_e164: string | null;
    updated_at: Date;
    total: string;
  }>(
    `SELECT o.message_id, o.conversation_id, o.status, o.kind, ord.number AS order_number,
            cu.full_name AS customer_name, c.profile_name, c.phone_e164, o.updated_at, count(*) OVER () AS total
       FROM outbound_messages o
       JOIN conversations c ON c.id = o.conversation_id
       LEFT JOIN customers cu ON cu.id = c.customer_id
       LEFT JOIN orders ord ON ord.id = o.order_id
      WHERE o.status IN ('DEAD', 'UNCERTAIN')
      ORDER BY o.updated_at DESC, o.id DESC
      LIMIT $1`,
    [limit],
    db,
  );
  return {
    total: Number(result.rows[0]?.total ?? 0),
    items: result.rows.map((row) => ({
      messageId: Number(row.message_id),
      conversationId: Number(row.conversation_id),
      status: row.status,
      kind: row.kind,
      orderNumber: row.order_number ? Number(row.order_number) : null,
      contact: { id: Number(row.conversation_id), customerName: row.customer_name, profileName: row.profile_name, phoneE164: row.phone_e164 },
      at: iso(row.updated_at),
    })),
  };
}

/** Gasto de IA de hoy (día argentino) contra el límite diario. */
export async function aiBudgetSource(db?: Queryable): Promise<Source<"ai">> {
  const result = await query<{ enabled: boolean; daily_budget_micros: string; cost: string; last_run_at: Date | null; day: string }>(
    `SELECT s.enabled, s.daily_budget_micros, coalesce(sum(r.cost_micros), 0) AS cost, max(r.created_at) AS last_run_at,
            to_char(now() AT TIME ZONE $1, 'YYYY-MM-DD') AS day
       FROM ai_settings s
       LEFT JOIN ai_runs r ON r.created_at >= date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1 AND r.cost_micros > 0
      WHERE s.id = 1
      GROUP BY s.id`,
    [TZ],
    db,
  );
  const row = result.rows[0]!;
  return {
    enabled: row.enabled,
    dailyBudgetMicros: Number(row.daily_budget_micros),
    costMicros: Number(row.cost),
    lastRunAt: row.last_run_at ? iso(row.last_run_at) : null,
    day: row.day,
  };
}

// ───────────── Avisos registrados (borrado manual) ─────────────

/**
 * Registra los avisos pendientes que todavía no estaban (la clave única evita duplicados entre pestañas y usuarios).
 * Si un aviso ya registrado cambió de texto (p. ej. el % de gasto de IA), se actualiza. Al registrar algo nuevo
 * se borran los avisos más viejos que la retención.
 */
export async function recordNotifications(items: NotificationItem[], db?: Queryable): Promise<void> {
  if (items.length === 0) return;
  const result = await query<{ inserted: boolean }>(
    `INSERT INTO notifications (key, kind, tone, title, detail, href, occurred_at)
     SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::timestamptz[])
     ON CONFLICT (key) DO UPDATE SET tone = excluded.tone, title = excluded.title, detail = excluded.detail
       WHERE (notifications.tone, notifications.title, notifications.detail) IS DISTINCT FROM (excluded.tone, excluded.title, excluded.detail)
     RETURNING (xmax = 0) AS inserted`,
    [
      items.map((i) => i.key),
      items.map((i) => i.kind),
      items.map((i) => i.tone),
      items.map((i) => i.title.slice(0, 200)),
      items.map((i) => i.detail.slice(0, 400)),
      items.map((i) => i.href),
      items.map((i) => i.at),
    ],
    db,
  );
  if (result.rows.some((row) => row.inserted)) {
    await query("DELETE FROM notifications WHERE created_at < now() - make_interval(days => $1)", [NOTIFICATIONS_RETENTION_DAYS], db);
  }
}

/** Avisos que el usuario no borró (todos juntos ni de a uno), de los tipos que puede ver; los más recientes primero. */
export async function listNotifications(
  userId: number,
  kinds: NotificationKind[],
  pendingKeys: Set<string>,
  limit: number,
  db?: Queryable,
): Promise<{ items: NotificationEntry[]; total: number }> {
  const result = await query<{ key: string; kind: NotificationKind; tone: "danger" | "warning"; title: string; detail: string; href: string; occurred_at: Date; total: string }>(
    `SELECT n.key, n.kind, n.tone, n.title, n.detail, n.href, n.occurred_at, count(*) OVER () AS total
       FROM notifications n
       LEFT JOIN notification_clears c ON c.user_id = $1
      WHERE n.kind = ANY($2::text[]) AND (c.cleared_at IS NULL OR n.created_at > c.cleared_at)
        AND NOT EXISTS (SELECT 1 FROM notification_dismissals d WHERE d.user_id = $1 AND d.notification_id = n.id)
      ORDER BY n.occurred_at DESC, n.id DESC
      LIMIT $3`,
    [userId, kinds, limit],
    db,
  );
  return {
    total: Number(result.rows[0]?.total ?? 0),
    items: result.rows.map((row) => ({
      key: row.key,
      kind: row.kind,
      tone: row.tone,
      title: row.title,
      detail: row.detail,
      href: row.href,
      at: iso(row.occurred_at),
      resolved: !pendingKeys.has(row.key),
    })),
  };
}

/** "Borrar notificaciones": oculta para este usuario todo lo registrado hasta ahora. */
export async function clearNotifications(userId: number, db?: Queryable): Promise<void> {
  await query(
    `INSERT INTO notification_clears (user_id, cleared_at) VALUES ($1, now())
     ON CONFLICT (user_id) DO UPDATE SET cleared_at = excluded.cleared_at`,
    [userId],
    db,
  );
}

/** ✕ de un aviso: lo oculta para este usuario. Si la clave no existe (p. ej. ya se borró por retención), no hace nada. */
export async function dismissNotification(userId: number, key: string, db?: Queryable): Promise<void> {
  await query(
    `INSERT INTO notification_dismissals (user_id, notification_id)
     SELECT $1, id FROM notifications WHERE key = $2
     ON CONFLICT DO NOTHING`,
    [userId, key],
    db,
  );
}
