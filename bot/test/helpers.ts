import { randomBytes, randomInt } from "node:crypto";
import { Redis } from "ioredis";
import { loadConfig, type BotConfig } from "../src/config.js";
import { getPool } from "../src/db.js";

/** Los tests de integración solo corren contra una base cuyo nombre termina en `_test`. */
export const INTEGRATION_ENABLED = (process.env.PGDATABASE ?? "").endsWith("_test");

export const db = () => getPool();
export const uid = () => randomBytes(4).toString("hex");
export const randomPhone = () => `+54911${randomInt(10_000_000, 99_999_999)}`;

export function testRedis(overrides: { port?: number } = {}): Redis {
  const redis = new Redis({
    host: process.env.REDIS_HOST ?? "redis",
    port: overrides.port ?? Number(process.env.REDIS_PORT ?? 6379),
    password: process.env.REDIS_PASSWORD || undefined,
    db: Number(process.env.REDIS_DB ?? 15),
    // La conexión sana espera a estar lista; la "caída" (puerto inválido) falla enseguida, como en producción.
    enableOfflineQueue: overrides.port === undefined,
    maxRetriesPerRequest: 1,
    lazyConnect: overrides.port !== undefined,
    retryStrategy: () => null,
  });
  // La conexión "caída" es intencional: sus errores no ensucian la salida del test.
  if (overrides.port !== undefined) redis.on("error", () => undefined);
  return redis;
}

/** Config de test: sin espera "escribiendo…" para que los tests sean rápidos. */
export function testConfig(env: Record<string, string> = {}): BotConfig {
  return loadConfig({ APP_ENV: "test", WHATSAPP_SEND_DELAY_MIN_MS: "0", WHATSAPP_SEND_DELAY_MAX_MS: "0", WHATSAPP_NOTIFICATIONS_ENABLED: "true", ...env });
}

export async function createCustomer(name = `Lucía ${uid()}`, phone = randomPhone()) {
  const result = await db().query<{ id: string }>("INSERT INTO customers (full_name, phone_e164) VALUES ($1, $2) RETURNING id", [name, phone]);
  return { id: Number(result.rows[0]!.id), name, phone };
}

/** Pedido mínimo con el estado indicado (los CHECK de la base exigen coherencia DELIVERY/PICKUP). */
export async function createOrder(customer: { id: number; name: string; phone: string }, deliveryType: "PICKUP" | "DELIVERY", status: string) {
  const delivery =
    deliveryType === "DELIVERY"
      ? { address: "Calle Test 1", zone: (await db().query<{ id: string }>("INSERT INTO delivery_zones (name, fee_cents, estimated_minutes) VALUES ($1, 0, 20) RETURNING id", [`Zona ${uid()}`])).rows[0]!.id }
      : { address: null, zone: null };
  const result = await db().query<{ id: string; number: string }>(
    `INSERT INTO orders (customer_id, customer_name, customer_phone_e164, delivery_type, status, payment_method_code,
                         subtotal_cents, total_cents, delivery_address, delivery_zone_id)
     VALUES ($1, $2, $3, $4, $5, 'CASH', 100000, 100000, $6, $7) RETURNING id, number`,
    [customer.id, customer.name, customer.phone, deliveryType, status, delivery.address, delivery.zone],
  );
  return { id: Number(result.rows[0]!.id), number: Number(result.rows[0]!.number) };
}

/** Mensaje saliente manual en cola (como lo crea el panel). */
export async function enqueueManual(toJid: string, body = "Hola, ¿cómo estás?") {
  const conversation = await db().query<{ id: string }>(
    `INSERT INTO conversations (wa_jid) VALUES ($1) ON CONFLICT (wa_jid) DO UPDATE SET wa_jid = EXCLUDED.wa_jid RETURNING id`,
    [toJid],
  );
  const conversationId = conversation.rows[0]!.id;
  const message = await db().query<{ id: string }>(
    "INSERT INTO messages (conversation_id, direction, body, send_status, source) VALUES ($1, 'OUT', $2, 'PENDING', 'PANEL') RETURNING id",
    [conversationId, body],
  );
  const outbound = await db().query<{ id: string }>(
    `INSERT INTO outbound_messages (idempotency_key, message_id, conversation_id, to_jid, body, kind, max_attempts)
     VALUES ($1, $2, $3, $4, $5, 'MANUAL', 3) RETURNING id`,
    [`msg:${uid()}`, message.rows[0]!.id, conversationId, toJid, body],
  );
  return { outboundId: Number(outbound.rows[0]!.id), messageId: Number(message.rows[0]!.id), conversationId: Number(conversationId) };
}

export async function outbound(id: number) {
  const result = await db().query<{ status: string; attempts: number; provider_message_id: string | null; last_error: string | null; available_at: Date }>(
    "SELECT status, attempts, provider_message_id, last_error, available_at FROM outbound_messages WHERE id = $1",
    [id],
  );
  return result.rows[0]!;
}

export async function message(id: number) {
  const result = await db().query<{ send_status: string; external_id: string | null; error: string | null }>(
    "SELECT send_status, external_id, error FROM messages WHERE id = $1",
    [id],
  );
  return result.rows[0]!;
}
