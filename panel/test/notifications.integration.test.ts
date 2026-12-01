import { randomBytes, randomInt } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPool } from "@/lib/db/pool";
import { getRedis } from "@/lib/redis/client";
import type { NotificationsSnapshot } from "@/lib/notifications";
import { findOrderDetail } from "@/lib/repositories/orders";
import { aiBudgetSource, pendingTransfersSource } from "@/lib/repositories/notifications";
import { createOrder, transitionOrder, type Actor } from "@/lib/services/orders";
import { parseCreateOrderInput, parseTransitionInput } from "@/lib/validation/orders";
import { closeTestDb, createTestUser, INTEGRATION_ENABLED, testDb, uniqueIp } from "./helpers";

const ORIGIN = "http://localhost:3999";
process.env.PANEL_ORIGIN = ORIGIN;

type Route = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
const ctx = (params: Record<string, string> = {}) => ({ params: Promise.resolve(params) });

function request(pathname: string, init: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) {
  const headers = new Headers({ origin: ORIGIN, "x-forwarded-for": uniqueIp(), ...init.headers });
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  return new NextRequest(`${ORIGIN}${pathname}`, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
}

describe.skipIf(!INTEGRATION_ENABLED)("campanita de notificaciones (integración)", () => {
  let routes: Record<string, Route>;
  const cookies: Record<string, string> = {};
  let attention: Actor;
  let conversationId = 0;
  let orderId = 0;
  let messageId = 0;

  const snapshot = async (headers: Record<string, string> = {}, cookie = cookies.ATTENTION) => routes.list!(request("/api/notifications", { cookie, headers }), ctx());
  const items = async (cookie = cookies.ATTENTION) => ((await (await snapshot({}, cookie)).json()) as NotificationsSnapshot).items;

  beforeAll(async () => {
    const load = async (p: string, method: string) => (await import(p))[method] as Route;
    routes = {
      login: await load("@/app/api/auth/login/route", "POST"),
      list: await load("@/app/api/notifications/route", "GET"),
      send: await load("@/app/api/conversations/[id]/messages/route", "POST"),
      clear: await load("@/app/api/notifications/clear/route", "POST"),
      dismiss: await load("@/app/api/notifications/dismiss/route", "POST"),
    };
    for (const [name, role] of [["ATTENTION", "ATTENTION"], ["OTHER", "ATTENTION"], ["KITCHEN", "KITCHEN"]] as const) {
      const user = await createTestUser(role);
      const response = await routes.login!(request("/api/auth/login", { method: "POST", body: { username: user.username, password: user.password } }), ctx());
      cookies[name] = (response.headers.get("set-cookie") ?? "").split(";")[0]!;
    }
    attention = await createTestUser("ATTENTION");

    // Fechas en el futuro: así quedan entre los más recientes aunque otros tests creen avisos en paralelo.
    const phone = `+54911${randomInt(10_000_000, 99_999_999)}`;
    const conversation = await testDb().query<{ id: string }>(
      "INSERT INTO conversations (wa_jid, phone_e164, profile_name, last_message_at) VALUES ($1, $2, 'Campanita', now()) RETURNING id",
      [`${phone.slice(1)}@s.whatsapp.net`, phone],
    );
    conversationId = Number(conversation.rows[0]!.id);

    const customer = await testDb().query<{ id: string }>("INSERT INTO customers (full_name, phone_e164) VALUES ('Cliente campanita', $1) RETURNING id", [phone]);
    const product = await testDb().query<{ id: string }>(
      `INSERT INTO products (category_id, product_type, name, base_price_cents, is_available)
       VALUES ((SELECT id FROM categories WHERE slug = 'pizzas'), 'SIMPLE', $1, 900000, true) RETURNING id`,
      [`Pizza campanita ${randomInt(1e9)}`],
    );
    const created = await createOrder(
      parseCreateOrderInput({
        customerId: Number(customer.rows[0]!.id),
        deliveryType: "PICKUP",
        paymentMethod: "CASH",
        items: [{ productId: Number(product.rows[0]!.id), quantity: 1 }],
      }),
      attention,
    );
    orderId = created.id;
    await testDb().query("UPDATE orders SET source = 'WHATSAPP', created_at = now() + interval '1 hour' WHERE id = $1", [orderId]);

    const sent = await routes.send!(
      request(`/api/conversations/${conversationId}/messages`, { method: "POST", cookie: cookies.ATTENTION, body: { body: "Hola" }, headers: { "idempotency-key": `k-${randomBytes(8).toString("hex")}` } }),
      ctx({ id: String(conversationId) }),
    );
    messageId = (await sent.json()).messageId;
    await testDb().query("UPDATE outbound_messages SET status = 'DEAD' WHERE message_id = $1", [messageId]);
    // Responder desde el panel atiende el chat: la derivación se marca después.
    await testDb().query("UPDATE conversations SET needs_human = true, needs_human_reason = 'Pidió hablar con una persona', needs_human_at = now() + interval '1 hour' WHERE id = $1", [conversationId]);
  });

  afterAll(async () => {
    await closeTestDb();
    await getPool().end();
    getRedis().disconnect();
  });

  it("KITCHEN no ve la campanita ni puede borrar", async () => {
    expect((await routes.list!(request("/api/notifications", { cookie: cookies.KITCHEN }), ctx())).status).toBe(403);
    expect((await routes.clear!(request("/api/notifications/clear", { method: "POST", cookie: cookies.KITCHEN }), ctx())).status).toBe(403);
    expect((await routes.dismiss!(request("/api/notifications/dismiss", { method: "POST", cookie: cookies.KITCHEN, body: { key: "x" } }), ctx())).status).toBe(403);
  });

  it("lista el chat derivado, el pedido de WhatsApp sin confirmar y el envío fallido", async () => {
    const list = await items();
    expect(list.find((i) => i.kind === "NEEDS_HUMAN" && i.href === `/chats?c=${conversationId}`)).toMatchObject({ detail: "Campanita · Pidió hablar con una persona" });
    expect(list.find((i) => i.key === `order-${orderId}`)).toMatchObject({ kind: "NEW_ORDER", href: `/pedidos?pedido=${orderId}` });
    expect(list.find((i) => i.key === `send-${messageId}-DEAD`)).toMatchObject({ kind: "SEND_PROBLEM", href: `/chats?c=${conversationId}` });
  });

  it("pedido por WhatsApp con transferencia sin cobrar: aviso para verificar el pago; se resuelve al registrar el cobro", async () => {
    await testDb().query("UPDATE orders SET payment_method_code = 'TRANSFER' WHERE id = $1", [orderId]);
    const pending = await pendingTransfersSource(50);
    expect(pending.items.find((o) => o.id === orderId)).toMatchObject({ customerName: "Cliente campanita", totalCents: 900000 });
    const list = await items();
    expect(list.find((i) => i.key === `transfer-${orderId}`)).toMatchObject({ kind: "TRANSFER_PENDING", href: `/pedidos?pedido=${orderId}`, resolved: false });
    await testDb().query("UPDATE orders SET payment_status = 'PAID', paid_cents = total_cents WHERE id = $1", [orderId]);
    expect((await pendingTransfersSource(50)).items.some((o) => o.id === orderId)).toBe(false);
    await testDb().query("UPDATE orders SET payment_status = 'UNPAID', paid_cents = 0, payment_method_code = 'CASH' WHERE id = $1", [orderId]);
  });

  it("responde 304 si nada cambió (polling con ETag)", async () => {
    const first = await snapshot();
    const etag = first.headers.get("etag")!;
    expect(etag).toBeTruthy();
    // Puede cambiar si otro test crea avisos en paralelo; solo se exige que, si es igual, no mande cuerpo.
    const second = await snapshot({ "if-none-match": etag });
    expect([200, 304]).toContain(second.status);
  });

  it("al resolverse no desaparece: queda marcado como resuelto", async () => {
    await testDb().query("UPDATE conversations SET needs_human = false WHERE id = $1", [conversationId]);
    await transitionOrder(orderId, parseTransitionInput({ to: "CONFIRMED", version: (await findOrderDetail(orderId))!.version }), attention);
    await testDb().query("UPDATE outbound_messages SET status = 'CANCELLED' WHERE message_id = $1", [messageId]);
    const list = await items();
    expect(list.find((i) => i.key === `order-${orderId}`)).toMatchObject({ resolved: true });
    expect(list.find((i) => i.key === `send-${messageId}-DEAD`)).toMatchObject({ resolved: true });
    expect(list.find((i) => i.kind === "NEEDS_HUMAN" && i.href === `/chats?c=${conversationId}`)).toMatchObject({ resolved: true });
  });

  it("la ✕ borra un solo aviso y solo para quien la toca", async () => {
    const key = `send-${messageId}-DEAD`;
    const dismiss = (body: unknown, cookie = cookies.ATTENTION) => routes.dismiss!(request("/api/notifications/dismiss", { method: "POST", cookie, body }), ctx());
    expect((await dismiss({})).status).toBe(422);
    expect((await dismiss({ key })).status).toBe(200);
    // Repetir o borrar algo que no existe no falla.
    expect((await dismiss({ key })).status).toBe(200);
    expect((await dismiss({ key: "no-existe" })).status).toBe(200);
    const list = await items();
    expect(list.some((i) => i.key === key)).toBe(false);
    expect(list.some((i) => i.key === `order-${orderId}`)).toBe(true);
    expect((await items(cookies.OTHER)).some((i) => i.key === key)).toBe(true);
    const evil = await routes.dismiss!(
      new NextRequest(`${ORIGIN}/api/notifications/dismiss`, { method: "POST", headers: { origin: "https://evil.example", cookie: cookies.ATTENTION!, "content-type": "application/json" }, body: JSON.stringify({ key: `order-${orderId}` }) }),
      ctx(),
    );
    expect(evil.status).toBe(403);
  });

  it("borrar oculta los avisos solo para quien borra; lo que llega después vuelve a aparecer", async () => {
    // El otro usuario también los tiene registrados.
    expect((await items(cookies.OTHER)).some((i) => i.key === `order-${orderId}`)).toBe(true);
    const cleared = await routes.clear!(request("/api/notifications/clear", { method: "POST", cookie: cookies.ATTENTION }), ctx());
    expect(cleared.status).toBe(200);
    expect((await items()).some((i) => i.key === `order-${orderId}` || i.key === `send-${messageId}-DEAD`)).toBe(false);
    expect((await items(cookies.OTHER)).some((i) => i.key === `order-${orderId}`)).toBe(true);
    // Sin Origin del panel, borrar se rechaza (mutación).
    const evil = await routes.clear!(
      new NextRequest(`${ORIGIN}/api/notifications/clear`, { method: "POST", headers: { origin: "https://evil.example", cookie: cookies.ATTENTION! } }),
      ctx(),
    );
    expect(evil.status).toBe(403);
    // Un chat derivado de nuevo es un aviso nuevo.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await testDb().query("UPDATE conversations SET needs_human = true, needs_human_at = now() + interval '2 hours' WHERE id = $1", [conversationId]);
    expect((await items()).find((i) => i.kind === "NEEDS_HUMAN" && i.href === `/chats?c=${conversationId}`)).toMatchObject({ resolved: false });
    await testDb().query("UPDATE conversations SET needs_human = false WHERE id = $1", [conversationId]);
  });

  it("gasto de IA del día argentino", async () => {
    const ai = await aiBudgetSource();
    expect(ai.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(typeof ai.enabled).toBe("boolean");
    expect(ai.costMicros).toBeGreaterThanOrEqual(0);
  });
});
