import { randomInt } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool } from "../src/db.js";
import { applyReceipt, recoverInterruptedSends, saveConnectionState, takeRequestedAction } from "../src/repositories/messaging.js";
import { dispatchOnce } from "../src/services/dispatcher.js";
import { storeIncoming } from "../src/services/inbound.js";
import { handleOrderEvent } from "../src/services/notifier.js";
import { Sender } from "../src/services/sender.js";
import { runConsumer, type StreamEvent } from "../src/services/stream-consumer.js";
import { FakeWhatsAppProvider } from "../src/whatsapp/fake-provider.js";
import { SendError, type IncomingMessage } from "../src/whatsapp/provider.js";
import {
  createCustomer,
  createOrder,
  db,
  enqueueManual,
  INTEGRATION_ENABLED,
  message,
  outbound,
  randomPhone,
  testConfig,
  testRedis,
  uid,
} from "./helpers.js";

const incoming = (overrides: Partial<IncomingMessage>): IncomingMessage => ({
  externalId: `IN${uid()}`,
  chatJid: "5491100000001@s.whatsapp.net",
  phoneJid: null,
  fromMe: false,
  profileName: "Lucía",
  type: "TEXT",
  body: "Hola",
  timestamp: new Date(),
  ...overrides,
});

const orderEvent = (orderId: number, to: string, deliveryType: string, createdAt = new Date()): StreamEvent => ({
  entryId: "0-1",
  eventId: 1,
  type: "order.status_changed",
  aggregateId: orderId,
  payload: { orderId, to, deliveryType },
  createdAt,
});

async function conversationByJid(jid: string) {
  const result = await db().query<{ id: string; phone_e164: string | null; customer_id: string | null; unread_count: number; profile_name: string | null; last_message_preview: string | null }>(
    "SELECT id, phone_e164, customer_id, unread_count, profile_name, last_message_preview FROM conversations WHERE wa_jid = $1",
    [jid],
  );
  return result.rows[0];
}

describe.skipIf(!INTEGRATION_ENABLED)("bot (integración)", () => {
  const redis = testRedis();

  beforeAll(async () => {
    await redis.flushdb();
  });

  afterAll(async () => {
    redis.disconnect();
    await closePool();
  });

  describe("mensajes entrantes", () => {
    it("crea la conversación, vincula al cliente por número y no duplica un mensaje repetido", async () => {
      const customer = await createCustomer();
      const jid = `${customer.phone.slice(1)}@s.whatsapp.net`;
      const msg = incoming({ chatJid: jid, body: "Quiero una muzza" });
      expect(await storeIncoming(msg)).toMatchObject({ direction: "IN" });
      expect(await storeIncoming(msg)).toBeNull();
      const conversation = (await conversationByJid(jid))!;
      expect(conversation).toMatchObject({ phone_e164: customer.phone, customer_id: String(customer.id), unread_count: 1, profile_name: "Lucía", last_message_preview: "Quiero una muzza" });
      const count = await db().query("SELECT 1 FROM messages WHERE external_id = $1", [msg.externalId]);
      expect(count.rowCount).toBe(1);
    });

    it("contacto con número oculto (@lid): sin número ni vínculo; se completa si WhatsApp informa el número", async () => {
      const customer = await createCustomer();
      const lid = `${Date.now()}${Math.floor(Math.random() * 1000)}@lid`;
      await storeIncoming(incoming({ chatJid: lid, profileName: null }));
      expect(await conversationByJid(lid)).toMatchObject({ phone_e164: null, customer_id: null, profile_name: null });
      await storeIncoming(incoming({ chatJid: lid, phoneJid: `${customer.phone.slice(1)}@s.whatsapp.net` }));
      expect(await conversationByJid(lid)).toMatchObject({ phone_e164: customer.phone, customer_id: String(customer.id) });
    });

    it("mensaje propio escrito desde el teléfono: saliente PHONE enviado, sin sumar no leídos", async () => {
      const jid = `${randomPhone().slice(1)}@s.whatsapp.net`;
      const msg = incoming({ chatJid: jid, fromMe: true, profileName: null, body: "Ya sale" });
      await storeIncoming(msg);
      const row = await db().query("SELECT direction, source, send_status FROM messages WHERE external_id = $1", [msg.externalId]);
      expect(row.rows[0]).toEqual({ direction: "OUT", source: "PHONE", send_status: "SENT" });
      expect((await conversationByJid(jid))!.unread_count).toBe(0);
    });
  });

  describe("envío (cola outbound)", () => {
    let provider: FakeWhatsAppProvider;
    beforeEach(async () => {
      provider = new FakeWhatsAppProvider();
      await provider.connect();
      // Cada test arranca con la cola vacía de pendientes.
      await db().query("UPDATE outbound_messages SET status = 'CANCELLED' WHERE status IN ('PENDING', 'FAILED')");
    });

    it("envía con el ID generado antes de enviar y marca SENT; los acuses solo avanzan", async () => {
      const phone = randomPhone();
      const job = await enqueueManual(`${phone.slice(1)}@s.whatsapp.net`);
      const sender = new Sender(provider, testConfig({ WHATSAPP_SEND_ALLOWLIST: phone }));
      expect(await sender.processNext()).toBe(true);
      const out = await outbound(job.outboundId);
      expect(out).toMatchObject({ status: "SENT", attempts: 1 });
      expect(provider.sent).toHaveLength(1);
      expect(provider.sent[0]!.messageId).toBe(out.provider_message_id);
      expect(await message(job.messageId)).toMatchObject({ send_status: "SENT", external_id: out.provider_message_id });

      await applyReceipt(out.provider_message_id!, "READ", db());
      await applyReceipt(out.provider_message_id!, "DELIVERED", db());
      expect((await message(job.messageId)).send_status).toBe("READ");
    });

    it("respeta la espera configurada (escribiendo…) entre 2 y 4 s por defecto", async () => {
      const phone = randomPhone();
      await enqueueManual(`${phone.slice(1)}@s.whatsapp.net`);
      const config = testConfig({ WHATSAPP_SEND_ALLOWLIST: phone, WHATSAPP_SEND_DELAY_MIN_MS: "2000", WHATSAPP_SEND_DELAY_MAX_MS: "4000" });
      await new Sender(provider, config).processNext();
      expect(provider.sent[0]!.typingMs).toBeGreaterThanOrEqual(2000);
      expect(provider.sent[0]!.typingMs).toBeLessThanOrEqual(4000);
    });

    it("sin conexión no consume intentos", async () => {
      const phone = randomPhone();
      const job = await enqueueManual(`${phone.slice(1)}@s.whatsapp.net`);
      await provider.disconnect();
      expect(await new Sender(provider, testConfig({ WHATSAPP_SEND_ALLOWLIST: phone })).processNext()).toBe(false);
      expect(await outbound(job.outboundId)).toMatchObject({ status: "PENDING", attempts: 0 });
    });

    it("reintentos limitados con espera creciente; agotados → DEAD y el mensaje queda FAILED", async () => {
      const phone = randomPhone();
      const job = await enqueueManual(`${phone.slice(1)}@s.whatsapp.net`); // max_attempts = 3
      const sender = new Sender(provider, testConfig({ WHATSAPP_SEND_ALLOWLIST: phone }));
      for (let attempt = 1; attempt <= 3; attempt++) {
        provider.nextSendErrors.push(new SendError("timeout de red", "retryable"));
        expect(await sender.processNext()).toBe(true);
        const out = await outbound(job.outboundId);
        if (attempt < 3) {
          expect(out).toMatchObject({ status: "FAILED", attempts: attempt });
          expect(out.available_at.getTime()).toBeGreaterThan(Date.now());
          await db().query("UPDATE outbound_messages SET available_at = now() WHERE id = $1", [job.outboundId]);
        } else {
          expect(out).toMatchObject({ status: "DEAD", attempts: 3 });
        }
      }
      expect((await message(job.messageId)).send_status).toBe("FAILED");
      expect(provider.sent).toHaveLength(0);
    });

    it("resultado incierto: UNCERTAIN, no se reenvía solo; un acuse posterior lo confirma", async () => {
      const phone = randomPhone();
      const job = await enqueueManual(`${phone.slice(1)}@s.whatsapp.net`);
      const sender = new Sender(provider, testConfig({ WHATSAPP_SEND_ALLOWLIST: phone }));
      provider.nextSendErrors.push(new SendError("Connection Closed", "uncertain"));
      await sender.processNext();
      const out = await outbound(job.outboundId);
      expect(out.status).toBe("UNCERTAIN");
      expect((await message(job.messageId)).send_status).toBe("UNCERTAIN");
      expect(await sender.processNext()).toBe(false);
      await applyReceipt(out.provider_message_id!, "DELIVERED", db());
      expect((await outbound(job.outboundId)).status).toBe("SENT");
      expect((await message(job.messageId)).send_status).toBe("DELIVERED");
    });

    it("si el bot se cortó durante un envío, al arrancar queda UNCERTAIN", async () => {
      const job = await enqueueManual(`${randomPhone().slice(1)}@s.whatsapp.net`);
      await db().query("UPDATE outbound_messages SET status = 'SENDING' WHERE id = $1", [job.outboundId]);
      expect(await recoverInterruptedSends()).toBeGreaterThanOrEqual(1);
      expect((await outbound(job.outboundId)).status).toBe("UNCERTAIN");
      expect((await message(job.messageId)).send_status).toBe("UNCERTAIN");
    });

    it("fuera de producción solo envía a la lista de permitidos", async () => {
      const job = await enqueueManual(`${randomPhone().slice(1)}@s.whatsapp.net`);
      await new Sender(provider, testConfig({ WHATSAPP_SEND_ALLOWLIST: "+5491199999999" })).processNext();
      expect((await outbound(job.outboundId)).status).toBe("SKIPPED");
      expect(provider.sent).toHaveLength(0);
    });

    it("contacto @lid: la lista de permitidos usa el número del cliente vinculado por una persona; el envío va al @lid", async () => {
      const lidJid = `${randomInt(10 ** 11, 10 ** 12)}@lid`;
      const customer = await createCustomer();
      const config = testConfig({ WHATSAPP_SEND_ALLOWLIST: customer.phone });
      const unlinked = await enqueueManual(lidJid);
      await new Sender(provider, config).processNext();
      expect((await outbound(unlinked.outboundId)).status).toBe("SKIPPED");

      await db().query("UPDATE conversations SET customer_id = $2 WHERE id = $1", [unlinked.conversationId, customer.id]);
      const linked = await enqueueManual(lidJid);
      await new Sender(provider, config).processNext();
      expect((await outbound(linked.outboundId)).status).toBe("SENT");
      expect(provider.sent.at(-1)?.jid).toBe(lidJid);
    });
  });

  describe("avisos de pedidos", () => {
    // Qué avisos se mandan lo decide la plantilla activa (Configuración). Por defecto solo "salió a reparto".
    const notifyConfig = (env: Record<string, string> = {}) => testConfig(env);
    const setTemplate = (code: string, enabled: boolean) => db().query("UPDATE message_templates SET is_enabled = $2 WHERE code = $1", [code, enabled]);

    it("por defecto solo avisa cuando sale el delivery; un pedido listo para retirar no avisa", async () => {
      const customer = await createCustomer();
      const pickup = await createOrder(customer, "PICKUP", "READY");
      expect(await handleOrderEvent(orderEvent(pickup.id, "READY", "PICKUP"), testConfig())).toBe("skipped:template_disabled");
      const delivery = await createOrder(customer, "DELIVERY", "OUT_FOR_DELIVERY");
      expect(await handleOrderEvent(orderEvent(delivery.id, "OUT_FOR_DELIVERY", "DELIVERY"), testConfig())).toBe("queued");
    });

    it("listo para retirar: un solo aviso aunque el evento se procese dos veces", async () => {
      const customer = await createCustomer(`[DEMO] Carla ${uid()}`);
      const order = await createOrder(customer, "PICKUP", "READY");
      const config = notifyConfig();
      await setTemplate("ORDER_READY_PICKUP", true);
      try {
        expect(await handleOrderEvent(orderEvent(order.id, "READY", "PICKUP"), config)).toBe("queued");
        expect(await handleOrderEvent(orderEvent(order.id, "READY", "PICKUP"), config)).toBe("duplicate");
      } finally {
        await setTemplate("ORDER_READY_PICKUP", false);
      }
      const rows = await db().query<{ body: string; template_code: string; to_jid: string }>(
        "SELECT body, template_code, to_jid FROM outbound_messages WHERE order_id = $1",
        [order.id],
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]).toMatchObject({ template_code: "ORDER_READY_PICKUP", to_jid: `${customer.phone.slice(1)}@s.whatsapp.net` });
      expect(rows.rows[0]!.body).toContain("Carla");
      expect(rows.rows[0]!.body).toContain(`#${order.number}`);
      const conversation = (await conversationByJid(`${customer.phone.slice(1)}@s.whatsapp.net`))!;
      expect(conversation.customer_id).toBe(String(customer.id));
    });

    it("caso real: si el cliente ya tiene un chat \"@lid\" vinculado, el aviso va a ese chat y no abre otro", async () => {
      const customer = await createCustomer();
      const order = await createOrder(customer, "DELIVERY", "OUT_FOR_DELIVERY");
      const lidJid = `${randomInt(10 ** 11, 10 ** 12)}@lid`;
      const lid = await db().query<{ id: string }>(
        "INSERT INTO conversations (wa_jid, phone_e164, customer_id, last_message_at) VALUES ($1, $2, $3, now()) RETURNING id",
        [lidJid, customer.phone, customer.id],
      );
      expect(await handleOrderEvent(orderEvent(order.id, "OUT_FOR_DELIVERY", "DELIVERY"), testConfig())).toBe("queued");
      const rows = await db().query<{ conversation_id: string; to_jid: string }>("SELECT conversation_id, to_jid FROM outbound_messages WHERE order_id = $1", [order.id]);
      expect(rows.rows).toEqual([{ conversation_id: lid.rows[0]!.id, to_jid: lidJid }]);
      expect(await conversationByJid(`${customer.phone.slice(1)}@s.whatsapp.net`)).toBeFalsy();
    });

    it("reglas: READY de un delivery no avisa; salió a reparto sí; confirmado apagado por defecto", async () => {
      const customer = await createCustomer();
      const ready = await createOrder(customer, "DELIVERY", "READY");
      const out = await createOrder(customer, "DELIVERY", "OUT_FOR_DELIVERY");
      const confirmed = await createOrder(customer, "PICKUP", "CONFIRMED");
      const config = notifyConfig();
      expect(await handleOrderEvent(orderEvent(ready.id, "READY", "DELIVERY"), config)).toBe("skipped:no_rule");
      expect(await handleOrderEvent(orderEvent(out.id, "OUT_FOR_DELIVERY", "DELIVERY"), config)).toBe("queued");
      expect(await handleOrderEvent(orderEvent(confirmed.id, "CONFIRMED", "PICKUP"), config)).toBe("skipped:template_disabled");
    });

    it("no avisa si están apagados, si el evento es viejo o si el pedido ya cambió de estado", async () => {
      const customer = await createCustomer();
      const order = await createOrder(customer, "PICKUP", "READY");
      expect(await handleOrderEvent(orderEvent(order.id, "READY", "PICKUP"), notifyConfig({ WHATSAPP_NOTIFICATIONS_ENABLED: "false" }))).toBe("skipped:disabled");
      const old = new Date(Date.now() - 31 * 60_000);
      expect(await handleOrderEvent(orderEvent(order.id, "READY", "PICKUP", old), notifyConfig())).toBe("skipped:too_old");
      const pickedUp = await createOrder(customer, "PICKUP", "PICKED_UP");
      expect(await handleOrderEvent(orderEvent(pickedUp.id, "READY", "PICKUP"), notifyConfig())).toBe("skipped:status_changed");
    });

    it("número sin WhatsApp → DEAD sin reintentos", async () => {
      const customer = await createCustomer();
      const order = await createOrder(customer, "DELIVERY", "OUT_FOR_DELIVERY");
      await db().query("UPDATE outbound_messages SET status = 'CANCELLED' WHERE status IN ('PENDING', 'FAILED')");
      await handleOrderEvent(orderEvent(order.id, "OUT_FOR_DELIVERY", "DELIVERY"), notifyConfig());
      const provider = new FakeWhatsAppProvider();
      await provider.connect();
      provider.withoutWhatsApp.add(customer.phone);
      await new Sender(provider, notifyConfig({ WHATSAPP_SEND_ALLOWLIST: customer.phone })).processNext();
      const row = await db().query<{ status: string; attempts: number }>("SELECT status, attempts FROM outbound_messages WHERE order_id = $1", [order.id]);
      expect(row.rows[0]).toEqual({ status: "DEAD", attempts: 1 });
    });
  });

  describe("outbox → Redis Streams", () => {
    async function insertEvent(key = `test:${uid()}`) {
      const result = await db().query<{ id: string }>(
        `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload)
         VALUES ('order.created', 'order', 1, $1, '{"orderId":1}') RETURNING id`,
        [key],
      );
      return Number(result.rows[0]!.id);
    }
    const eventRow = async (id: number) =>
      (await db().query<{ status: string; attempts: number; available_at: Date }>("SELECT status, attempts, available_at FROM outbox_events WHERE id = $1", [id])).rows[0]!;

    it("publica eventos pendientes y los marca PUBLISHED", async () => {
      const stream = `test:events:${uid()}`;
      const id = await insertEvent();
      expect(await dispatchOnce(redis, stream)).toBeGreaterThanOrEqual(1);
      expect((await eventRow(id)).status).toBe("PUBLISHED");
      const entries = await redis.xrange(stream, "-", "+");
      expect(entries.some(([, fields]) => fields.includes(String(id)))).toBe(true);
    });

    it("con Redis caído los eventos quedan PENDING y se publican cuando vuelve", async () => {
      const stream = `test:events:${uid()}`;
      await db().query("UPDATE outbox_events SET status = 'PUBLISHED' WHERE status = 'PENDING'");
      const id = await insertEvent();
      const down = testRedis({ port: 1 });
      expect(await dispatchOnce(down, stream)).toBe(0);
      down.disconnect();
      const pending = await eventRow(id);
      expect(pending).toMatchObject({ status: "PENDING", attempts: 1 });
      expect(pending.available_at.getTime()).toBeGreaterThan(Date.now());
      await db().query("UPDATE outbox_events SET available_at = now() WHERE id = $1", [id]);
      expect(await dispatchOnce(redis, stream)).toBe(1);
      expect((await eventRow(id)).status).toBe("PUBLISHED");
    });

    it("consumidor: procesa y confirma; si falla reintenta y tras el máximo va a descartados (DLQ)", async () => {
      const stream = `test:events:${uid()}`;
      const dead = `${stream}:dead`;
      await redis.xadd(stream, "*", "eventId", "1", "type", "ok", "aggregateId", "1", "payload", "{}", "createdAt", new Date().toISOString());
      await redis.xadd(stream, "*", "eventId", "2", "type", "boom", "aggregateId", "1", "payload", "{}", "createdAt", new Date().toISOString());
      const seen: string[] = [];
      const controller = new AbortController();
      const consumerRedis = testRedis();
      const run = runConsumer({
        redis: consumerRedis,
        stream,
        deadStream: dead,
        group: "test",
        consumer: "c1",
        signal: controller.signal,
        maxDeliveries: 2,
        claimIdleMs: 50,
        blockMs: 100,
        handle: async (event) => {
          seen.push(event.type);
          if (event.type === "boom") throw new Error("falla simulada");
        },
      });
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && (await redis.xlen(dead)) === 0) await new Promise((r) => setTimeout(r, 100));
      controller.abort();
      await run;
      consumerRedis.disconnect();
      expect(seen.filter((type) => type === "ok")).toHaveLength(1);
      expect(seen.filter((type) => type === "boom").length).toBeGreaterThanOrEqual(2);
      expect(await redis.xlen(dead)).toBe(1);
      const pending = (await redis.xpending(stream, "test")) as [number, ...unknown[]];
      expect(pending[0]).toBe(0);
    });
  });

  describe("estado de conexión y órdenes del panel", () => {
    it("guarda el estado (el QR solo en QR_PENDING) y toma la orden pendiente una sola vez", async () => {
      await saveConnectionState({ status: "QR_PENDING", phoneE164: null, qr: "2@abc", lastError: null });
      let row = (await db().query("SELECT status, qr FROM whatsapp_connection_state")).rows[0];
      expect(row).toEqual({ status: "QR_PENDING", qr: "2@abc" });
      await saveConnectionState({ status: "CONNECTED", phoneE164: "+5491100000999", qr: "2@abc", lastError: null });
      row = (await db().query("SELECT status, qr, phone_e164 FROM whatsapp_connection_state")).rows[0];
      expect(row).toEqual({ status: "CONNECTED", qr: null, phone_e164: "+5491100000999" });

      await db().query("UPDATE whatsapp_connection_state SET requested_action = 'LOGOUT', requested_at = now()");
      expect(await takeRequestedAction()).toBe("LOGOUT");
      expect(await takeRequestedAction()).toBeNull();
    });
  });
});
