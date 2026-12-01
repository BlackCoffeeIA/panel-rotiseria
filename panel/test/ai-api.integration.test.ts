import { randomBytes, randomInt } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPool } from "@/lib/db/pool";
import { getRedis } from "@/lib/redis/client";
import { closeTestDb, createTestUser, INTEGRATION_ENABLED, testDb, uniqueIp } from "./helpers";

const ORIGIN = "http://localhost:3999";
const TOKEN = randomBytes(24).toString("hex");
process.env.PANEL_ORIGIN = ORIGIN;
process.env.BOT_INTERNAL_TOKEN = TOKEN;

type Route = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
const ctx = (params: Record<string, string> = {}) => ({ params: Promise.resolve(params) });
const hex = () => randomBytes(4).toString("hex");
const randomPhone = () => `+54911${randomInt(10_000_000, 99_999_999)}`;

function request(pathname: string, init: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string>; origin?: string | null } = {}) {
  const headers = new Headers({ "x-forwarded-for": uniqueIp(), ...init.headers });
  if (init.origin !== null) headers.set("origin", init.origin ?? ORIGIN);
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  return new NextRequest(`${ORIGIN}${pathname}`, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
}

/** Petición del bot: sin cookie ni Origin, con el token interno. */
const botRequest = (pathname: string, init: { method?: string; body?: unknown; token?: string | null } = {}) =>
  request(pathname, {
    method: init.method,
    body: init.body,
    origin: null,
    headers: init.token === null ? {} : { authorization: `Bearer ${init.token ?? TOKEN}` },
  });

describe.skipIf(!INTEGRATION_ENABLED)("IA: canal interno del bot, modo IA/HUMANO y ajustes (integración)", () => {
  let routes: Record<string, Route>;
  const cookies: Record<string, string> = {};
  let productId = 0;
  let hiddenProductId = 0;

  async function conversation(options: { phone?: string | null; jid?: string; customerId?: number; mode?: "AI" | "HUMAN" } = {}) {
    const phone = options.phone === undefined ? randomPhone() : options.phone;
    const jid = options.jid ?? (phone ? `${phone.slice(1)}@s.whatsapp.net` : `${randomInt(10 ** 11, 10 ** 12)}@lid`);
    const result = await testDb().query<{ id: string }>(
      "INSERT INTO conversations (wa_jid, phone_e164, customer_id, mode) VALUES ($1, $2, $3, $4) RETURNING id",
      [jid, phone, options.customerId ?? null, options.mode ?? "HUMAN"],
    );
    return { id: Number(result.rows[0]!.id), phone };
  }

  const pickup = (items: unknown[]) => ({ deliveryType: "PICKUP", paymentMethod: "CASH", items });

  beforeAll(async () => {
    const load = async (p: string, method: string) => (await import(p))[method] as Route;
    routes = {
      login: await load("@/app/api/auth/login/route", "POST"),
      context: await load("@/app/api/internal/bot/context/route", "GET"),
      quote: await load("@/app/api/internal/bot/quote/route", "POST"),
      botOrder: await load("@/app/api/internal/bot/orders/route", "POST"),
      customerOrders: await load("@/app/api/internal/bot/customers/[id]/orders/route", "GET"),
      customerAddresses: await load("@/app/api/internal/bot/customers/[id]/addresses/route", "GET"),
      list: await load("@/app/api/conversations/route", "GET"),
      patch: await load("@/app/api/conversations/[id]/route", "PATCH"),
      send: await load("@/app/api/conversations/[id]/messages/route", "POST"),
      aiGet: await load("@/app/api/ai/settings/route", "GET"),
      aiPut: await load("@/app/api/ai/settings/route", "PUT"),
    };
    for (const role of ["ADMIN", "ATTENTION", "KITCHEN"] as const) {
      const user = await createTestUser(role);
      const response = await routes.login!(request("/api/auth/login", { method: "POST", body: { username: user.username, password: user.password } }), ctx());
      cookies[role] = (response.headers.get("set-cookie") ?? "").split(";")[0]!;
    }
    const category = "(SELECT id FROM categories WHERE slug = 'bebidas')";
    productId = Number(
      (await testDb().query<{ id: string }>(`INSERT INTO products (category_id, name, base_price_cents) VALUES (${category}, $1, 250000) RETURNING id`, [`Gaseosa IA ${hex()}`]))
        .rows[0]!.id,
    );
    hiddenProductId = Number(
      (
        await testDb().query<{ id: string }>(
          `INSERT INTO products (category_id, name, base_price_cents, is_visible_whatsapp) VALUES (${category}, $1, 100000, false) RETURNING id`,
          [`Oculto IA ${hex()}`],
        )
      ).rows[0]!.id,
    );
  });

  afterAll(async () => {
    await closeTestDb();
    await getPool().end();
    getRedis().disconnect();
  });

  describe("canal interno bot → panel", () => {
    it("sin token, con token incorrecto o con sesión de usuario → 401", async () => {
      expect((await routes.context!(botRequest("/api/internal/bot/context", { token: null }), ctx())).status).toBe(401);
      expect((await routes.context!(botRequest("/api/internal/bot/context", { token: `${TOKEN}x` }), ctx())).status).toBe(401);
      expect((await routes.context!(request("/api/internal/bot/context", { cookie: cookies.ADMIN }), ctx())).status).toBe(401);
    });

    it("contexto: negocio, horarios, zonas, medios de pago y solo productos visibles en WhatsApp", async () => {
      const response = await routes.context!(botRequest("/api/internal/bot/context"), ctx());
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body).toHaveProperty("openNow");
      expect(Array.isArray(body.hours)).toBe(true);
      expect(body.paymentMethods.some((m: { code: string }) => m.code === "CASH")).toBe(true);
      const ids = body.products.map((p: { id: number }) => p.id);
      expect(ids).toContain(productId);
      expect(ids).not.toContain(hiddenProductId);
      expect(body.products.find((p: { id: number }) => p.id === productId)).toMatchObject({ priceCents: 250000, available: true });
    });

    it("cotización: el servidor calcula el total; un producto oculto en WhatsApp no se puede pedir", async () => {
      const ok = await routes.quote!(botRequest("/api/internal/bot/quote", { method: "POST", body: pickup([{ productId, quantity: 2, unitPriceCents: 1 }]) }), ctx());
      expect(ok.status).toBe(200);
      expect((await ok.json()).totalCents).toBe(500000);
      const hidden = await routes.quote!(botRequest("/api/internal/bot/quote", { method: "POST", body: pickup([{ productId: hiddenProductId, quantity: 1 }]) }), ctx());
      expect(hidden.status).toBe(422);
    });

    it("pedido del bot: registra al cliente con el número de WhatsApp, entra NEW con origen WHATSAPP/BOT y vincula la conversación", async () => {
      const conv = await conversation();
      const body = { conversationId: conv.id, customerName: "Marta Bot", expectedTotalCents: 250000, order: pickup([{ productId, quantity: 1 }]) };
      const response = await routes.botOrder!(botRequest("/api/internal/bot/orders", { method: "POST", body }), ctx());
      expect(response.status).toBe(201);
      const created = await response.json();
      const order = await testDb().query<{ status: string; source: string; created_by: string | null; customer_name: string; customer_phone_e164: string }>(
        "SELECT status, source, created_by, customer_name, customer_phone_e164 FROM orders WHERE id = $1",
        [created.id],
      );
      expect(order.rows[0]).toMatchObject({ status: "NEW", source: "WHATSAPP", created_by: null, customer_name: "Marta Bot", customer_phone_e164: conv.phone });
      const history = await testDb().query<{ origin: string; actor_user_id: string | null }>("SELECT origin, actor_user_id FROM order_status_history WHERE order_id = $1", [created.id]);
      expect(history.rows).toEqual([{ origin: "BOT", actor_user_id: null }]);
      const linked = await testDb().query<{ customer_id: string; order_id: string }>("SELECT customer_id, order_id FROM conversations WHERE id = $1", [conv.id]);
      expect(Number(linked.rows[0]!.customer_id)).toBe(created.customerId);
      expect(Number(linked.rows[0]!.order_id)).toBe(created.id);

      // Un segundo pedido reutiliza al cliente (no lo duplica) y se puede consultar.
      const again = await (await routes.botOrder!(botRequest("/api/internal/bot/orders", { method: "POST", body }), ctx())).json();
      expect(again.customerId).toBe(created.customerId);
      const orders = await (await routes.customerOrders!(botRequest(`/api/internal/bot/customers/${created.customerId}/orders`), ctx({ id: String(created.customerId) }))).json();
      expect(orders.items).toHaveLength(2);
      expect(orders.items[0]).toMatchObject({ status: "NEW", statusLabel: expect.any(String) });
    });

    it("direcciones guardadas: el bot las consulta y repetir el delivery a la misma calle no la duplica", async () => {
      const zone = Number(
        (await testDb().query<{ id: string }>("INSERT INTO delivery_zones (name, fee_cents, estimated_minutes) VALUES ($1, 50000, 30) RETURNING id", [`Zona IA ${hex()}`])).rows[0]!.id,
      );
      const zonesEnabled = (await testDb().query<{ on: boolean }>("SELECT delivery_zones_enabled AS on FROM business_settings")).rows[0]?.on !== false;
      const conv = await conversation();
      const delivery = (street: string) => ({ deliveryType: "DELIVERY", paymentMethod: "CASH", zoneId: zone, address: { street, details: "Depto 3" }, saveAddress: true, items: [{ productId, quantity: 1 }] });
      const order = async (street: string) => {
        const quote = await (await routes.quote!(botRequest("/api/internal/bot/quote", { method: "POST", body: delivery(street) }), ctx())).json();
        const body = { conversationId: conv.id, customerName: "Rita Bot", expectedTotalCents: quote.totalCents, order: delivery(street) };
        const response = await routes.botOrder!(botRequest("/api/internal/bot/orders", { method: "POST", body }), ctx());
        expect(response.status).toBe(201);
        return (await response.json()).customerId as number;
      };
      const customerId = await order("Av. Rivadavia 2122");
      await order("  av. rivadavia 2122 ");
      const list = async () => (await (await routes.customerAddresses!(botRequest(`/api/internal/bot/customers/${customerId}/addresses`), ctx({ id: String(customerId) }))).json()).items;
      expect(await list()).toEqual([{ street: "Av. Rivadavia 2122", details: "Depto 3", deliveryInstructions: "", zoneId: zonesEnabled ? zone : null, zoneName: zonesEnabled ? expect.any(String) : null, isDefault: true }]);
      // si el cliente da otra dirección, pasa a ser la principal (la que el bot ofrece después);
      // volver a la anterior la vuelve principal, sin duplicarla.
      await order("Calle Nueva 55");
      expect((await list()).map((a: { street: string; isDefault: boolean }) => [a.street, a.isDefault])).toEqual([["Calle Nueva 55", true], ["Av. Rivadavia 2122", false]]);
      await order("av. rivadavia 2122");
      expect((await list()).map((a: { street: string; isDefault: boolean }) => [a.street, a.isDefault])).toEqual([["Av. Rivadavia 2122", true], ["Calle Nueva 55", false]]);
      // Una zona desactivada no se ofrece: la IA la vuelve a preguntar.
      await testDb().query("UPDATE delivery_zones SET is_active = false WHERE id = $1", [zone]);
      expect((await list())[0]).toMatchObject({ zoneId: null, zoneName: null });
      expect((await routes.customerAddresses!(botRequest(`/api/internal/bot/customers/${customerId}/addresses`, { token: null }), ctx({ id: String(customerId) }))).status).toBe(401);
    });

    it("si el total cambió desde la cotización → 409 PRICE_CHANGED y no se crea nada", async () => {
      const conv = await conversation();
      const body = { conversationId: conv.id, customerName: "Precio Viejo", expectedTotalCents: 1, order: pickup([{ productId, quantity: 1 }]) };
      const response = await routes.botOrder!(botRequest("/api/internal/bot/orders", { method: "POST", body }), ctx());
      expect(response.status).toBe(409);
      expect((await response.json()).error.code).toBe("PRICE_CHANGED");
      const customers = await testDb().query("SELECT 1 FROM customers WHERE phone_e164 = $1", [conv.phone]);
      expect(customers.rowCount).toBe(0);
    });

    it("contacto con número oculto y sin cliente vinculado → 422 CUSTOMER_UNKNOWN; sin nombre → CUSTOMER_NAME_REQUIRED", async () => {
      const hidden = await conversation({ phone: null });
      const order = pickup([{ productId, quantity: 1 }]);
      const r1 = await routes.botOrder!(botRequest("/api/internal/bot/orders", { method: "POST", body: { conversationId: hidden.id, customerName: "X", expectedTotalCents: 250000, order } }), ctx());
      expect((await r1.json()).error.code).toBe("CUSTOMER_UNKNOWN");
      const visible = await conversation();
      const r2 = await routes.botOrder!(botRequest("/api/internal/bot/orders", { method: "POST", body: { conversationId: visible.id, expectedTotalCents: 250000, order } }), ctx());
      expect((await r2.json()).error.code).toBe("CUSTOMER_NAME_REQUIRED");
    });
  });

  describe("modo IA/HUMANO y derivación", () => {
    const patch = (cookie: string, id: number, body: unknown) =>
      routes.patch!(request(`/api/conversations/${id}`, { method: "PATCH", cookie, body }), ctx({ id: String(id) }));

    it("activar IA marca los mensajes previos como ya considerados y limpia 'necesita atención'", async () => {
      const conv = await conversation();
      const message = await testDb().query<{ id: string }>(
        "INSERT INTO messages (conversation_id, external_id, direction, body, source) VALUES ($1, $2, 'IN', 'hola', 'CUSTOMER') RETURNING id",
        [conv.id, `IN-${hex()}`],
      );
      await testDb().query("UPDATE conversations SET needs_human = true, needs_human_reason = 'test' WHERE id = $1", [conv.id]);
      expect((await patch(cookies.ATTENTION!, conv.id, { mode: "AI" })).status).toBe(200);
      const row = await testDb().query<{ mode: string; needs_human: boolean; ai_last_message_id: string }>(
        "SELECT mode, needs_human, ai_last_message_id FROM conversations WHERE id = $1",
        [conv.id],
      );
      expect(row.rows[0]).toMatchObject({ mode: "AI", needs_human: false, ai_last_message_id: message.rows[0]!.id });
      expect((await patch(cookies.ATTENTION!, conv.id, { mode: "ROBOT" })).status).toBe(422);
    });

    it("si una persona responde desde el panel, la IA se apaga en ese chat y se quita la marca", async () => {
      const conv = await conversation({ mode: "AI" });
      await testDb().query("UPDATE conversations SET needs_human = true WHERE id = $1", [conv.id]);
      const response = await routes.send!(
        request(`/api/conversations/${conv.id}/messages`, { method: "POST", cookie: cookies.ATTENTION, body: { body: "Hola, te atiendo yo" }, headers: { "idempotency-key": `k-${hex()}${hex()}` } }),
        ctx({ id: String(conv.id) }),
      );
      expect(response.status).toBe(201);
      const row = await testDb().query<{ mode: string; needs_human: boolean }>("SELECT mode, needs_human FROM conversations WHERE id = $1", [conv.id]);
      expect(row.rows[0]).toEqual({ mode: "HUMAN", needs_human: false });
    });

    it("filtro 'necesita atención' y marcar como atendida", async () => {
      const conv = await conversation();
      await testDb().query("UPDATE conversations SET needs_human = true, needs_human_reason = 'Pidió hablar con una persona', last_message_at = now() WHERE id = $1", [conv.id]);
      const list = await (await routes.list!(request("/api/conversations?attention=1", { cookie: cookies.ATTENTION }), ctx())).json();
      expect(list.items.every((c: { needsHuman: boolean }) => c.needsHuman)).toBe(true);
      expect(list.items.find((c: { id: number }) => c.id === conv.id)).toMatchObject({ needsHumanReason: "Pidió hablar con una persona" });
      expect((await patch(cookies.ATTENTION!, conv.id, { needsHuman: false })).status).toBe(200);
      expect((await patch(cookies.ATTENTION!, conv.id, { needsHuman: true })).status).toBe(422);
      const after = await (await routes.list!(request("/api/conversations?attention=1", { cookie: cookies.ATTENTION }), ctx())).json();
      expect(after.items.some((c: { id: number }) => c.id === conv.id)).toBe(false);
    });
  });

  describe("ajustes de la IA", () => {
    it("ATTENTION ve el estado pero solo ADMIN cambia el interruptor y el límite; queda auditado", async () => {
      const view = await routes.aiGet!(request("/api/ai/settings", { cookie: cookies.ATTENTION }), ctx());
      expect(view.status).toBe(200);
      expect(await view.json()).toMatchObject({ enabled: false, dailyBudgetMicros: 1_000_000, today: { costMicros: expect.any(Number) } });
      expect((await routes.aiGet!(request("/api/ai/settings", { cookie: cookies.KITCHEN }), ctx())).status).toBe(403);
      const body = { enabled: true, dailyBudgetMicros: 2_500_000 };
      expect((await routes.aiPut!(request("/api/ai/settings", { method: "PUT", cookie: cookies.ATTENTION, body }), ctx())).status).toBe(403);
      const saved = await routes.aiPut!(request("/api/ai/settings", { method: "PUT", cookie: cookies.ADMIN, body }), ctx());
      expect(saved.status).toBe(200);
      expect(await saved.json()).toMatchObject(body);
      expect((await routes.aiPut!(request("/api/ai/settings", { method: "PUT", cookie: cookies.ADMIN, body: { enabled: true, dailyBudgetMicros: -1 } }), ctx())).status).toBe(422);
      const audit = await testDb().query("SELECT 1 FROM audit_log WHERE action = 'ai.settings'");
      expect(audit.rowCount).toBeGreaterThan(0);
      await routes.aiPut!(request("/api/ai/settings", { method: "PUT", cookie: cookies.ADMIN, body: { enabled: false, dailyBudgetMicros: 1_000_000 } }), ctx());
    });

    it("el gasto de hoy suma las ejecuciones registradas", async () => {
      const conv = await conversation();
      await testDb().query("INSERT INTO ai_runs (conversation_id, kind, model, outcome, cost_micros) VALUES ($1, 'REPLY', 'test', 'REPLIED', 1234)", [conv.id]);
      const settings = await (await routes.aiGet!(request("/api/ai/settings", { cookie: cookies.ADMIN }), ctx())).json();
      expect(settings.today.costMicros).toBeGreaterThanOrEqual(1234);
      expect(settings.today.replies).toBeGreaterThanOrEqual(1);
    });
  });
});
