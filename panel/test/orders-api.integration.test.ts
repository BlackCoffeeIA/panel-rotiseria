import { randomBytes, randomInt } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPool } from "@/lib/db/pool";
import { getRedis } from "@/lib/redis/client";
import { closeTestDb, createTestUser, INTEGRATION_ENABLED, testDb, uniqueIp } from "./helpers";

const ORIGIN = "http://localhost:3999";
process.env.PANEL_ORIGIN = ORIGIN;

type Route = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
const ctx = (params: Record<string, string> = {}) => ({ params: Promise.resolve(params) });

function request(pathname: string, init: { method?: string; body?: unknown; cookie?: string; origin?: string; headers?: Record<string, string> } = {}) {
  const headers = new Headers({ origin: init.origin ?? ORIGIN, "x-forwarded-for": uniqueIp(), ...init.headers });
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  return new NextRequest(`${ORIGIN}${pathname}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

describe.skipIf(!INTEGRATION_ENABLED)("API de pedidos y cocina (integración)", () => {
  let routes: Record<string, Route>;
  const cookies: Record<string, string> = {};
  let customerId = 0;
  let productId = 0;
  const phone = `+54911${randomInt(10_000_000, 99_999_999)}`;

  beforeAll(async () => {
    const load = async (p: string, method: string) => (await import(p))[method] as Route;
    routes = {
      login: await load("@/app/api/auth/login/route", "POST"),
      listOrders: await load("@/app/api/orders/route", "GET"),
      createOrder: await load("@/app/api/orders/route", "POST"),
      getOrder: await load("@/app/api/orders/[id]/route", "GET"),
      patchOrder: await load("@/app/api/orders/[id]/route", "PATCH"),
      transition: await load("@/app/api/orders/[id]/transitions/route", "POST"),
      payment: await load("@/app/api/orders/[id]/payments/route", "POST"),
      summary: await load("@/app/api/orders/summary/route", "GET"),
      quote: await load("@/app/api/orders/quote/route", "POST"),
      catalog: await load("@/app/api/orders/catalog/route", "GET"),
      board: await load("@/app/api/kitchen/board/route", "GET"),
      customerOrders: await load("@/app/api/customers/[id]/orders/route", "GET"),
    };
    for (const role of ["ADMIN", "ATTENTION", "KITCHEN"] as const) {
      const user = await createTestUser(role);
      const response = await routes.login!(request("/api/auth/login", { method: "POST", body: { username: user.username, password: user.password } }), ctx());
      cookies[role] = (response.headers.get("set-cookie") ?? "").split(";")[0]!;
    }
    // Segunda sesión de cocina (otra tablet).
    const tablet = await createTestUser("KITCHEN");
    const response = await routes.login!(request("/api/auth/login", { method: "POST", body: { username: tablet.username, password: tablet.password } }), ctx());
    cookies.KITCHEN2 = (response.headers.get("set-cookie") ?? "").split(";")[0]!;

    const product = await testDb().query<{ id: string }>(
      "INSERT INTO products (category_id, name, base_price_cents) VALUES ((SELECT id FROM categories WHERE slug = 'bebidas'), $1, 300000) RETURNING id",
      [`Bebida API ${randomBytes(3).toString("hex")}`],
    );
    productId = Number(product.rows[0]!.id);
    const customer = await testDb().query<{ id: string }>("INSERT INTO customers (full_name, phone_e164) VALUES ('Lucía Api', $1) RETURNING id", [phone]);
    customerId = Number(customer.rows[0]!.id);
  });

  afterAll(async () => {
    await closeTestDb();
    await getPool().end();
    getRedis().disconnect();
  });

  const newOrder = (cookie: string, confirm = true) =>
    routes.createOrder!(
      request("/api/orders", {
        method: "POST",
        cookie,
        body: { customerId, deliveryType: "PICKUP", paymentMethod: "CASH", confirm, items: [{ productId, quantity: 1 }] },
      }),
      ctx(),
    );

  const transition = (cookie: string, id: number, body: Record<string, unknown>, origin?: string) =>
    routes.transition!(request(`/api/orders/${id}/transitions`, { method: "POST", cookie, body, origin }), ctx({ id: String(id) }));

  it("KITCHEN no accede a pedidos completos, cobros, catálogo de pedidos ni clientes", async () => {
    expect((await routes.listOrders!(request("/api/orders", { cookie: cookies.KITCHEN }), ctx())).status).toBe(403);
    expect((await newOrder(cookies.KITCHEN!)).status).toBe(403);
    expect((await routes.summary!(request("/api/orders/summary", { cookie: cookies.KITCHEN }), ctx())).status).toBe(403);
    expect((await routes.catalog!(request("/api/orders/catalog", { cookie: cookies.KITCHEN }), ctx())).status).toBe(403);
    expect((await routes.getOrder!(request("/api/orders/1", { cookie: cookies.KITCHEN }), ctx({ id: "1" }))).status).toBe(403);
    expect(
      (await routes.payment!(request("/api/orders/1/payments", { method: "POST", cookie: cookies.KITCHEN, body: { amountCents: 1, paymentMethod: "CASH" } }), ctx({ id: "1" })))
        .status,
    ).toBe(403);
    expect((await routes.customerOrders!(request(`/api/customers/${customerId}/orders`, { cookie: cookies.KITCHEN }), ctx({ id: String(customerId) }))).status).toBe(403);
    expect((await routes.listOrders!(request("/api/orders"), ctx())).status).toBe(401);
  });

  it("ATTENTION crea un pedido confirmado; cocina lo ve sin teléfono ni importes", async () => {
    const created = await newOrder(cookies.ATTENTION!);
    expect(created.status).toBe(201);
    const { id, status } = await created.json();
    expect(status).toBe("CONFIRMED");

    const kitchenBoard = await (await routes.board!(request("/api/kitchen/board", { cookie: cookies.KITCHEN }), ctx())).json();
    const card = kitchenBoard.items.find((o: { id: number }) => o.id === id);
    expect(card).toMatchObject({ customerFirstName: "Lucía", status: "CONFIRMED" });
    const raw = JSON.stringify(kitchenBoard);
    expect(raw).not.toContain(phone);
    expect(raw).not.toContain("totalCents");
    expect(raw).not.toContain("paymentStatus");

    const adminBoard = await (await routes.board!(request("/api/kitchen/board", { cookie: cookies.ADMIN }), ctx())).json();
    expect(adminBoard.items.find((o: { id: number }) => o.id === id)).toMatchObject({ contact: { phone }, totalCents: 300000 });
  });

  it("polling con ETag: 304 si no cambió nada y 200 cuando cambia", async () => {
    const first = await routes.board!(request("/api/kitchen/board", { cookie: cookies.KITCHEN }), ctx());
    const etag = first.headers.get("etag")!;
    expect(etag).toMatch(/^W\//);
    expect(first.headers.get("cache-control")).toBe("no-store");
    const same = await routes.board!(request("/api/kitchen/board", { cookie: cookies.KITCHEN, headers: { "if-none-match": etag } }), ctx());
    expect(same.status).toBe(304);
    await newOrder(cookies.ADMIN!);
    const changed = await routes.board!(request("/api/kitchen/board", { cookie: cookies.KITCHEN, headers: { "if-none-match": etag } }), ctx());
    expect(changed.status).toBe(200);
  });

  it("dos tablets mueven la misma tarjeta: una 200 y la otra 409 con el estado actual", async () => {
    const { id } = await (await newOrder(cookies.ADMIN!)).json();
    const { version } = await (await routes.getOrder!(request(`/api/orders/${id}`, { cookie: cookies.ADMIN }), ctx({ id: String(id) }))).json();
    const [a, b] = await Promise.all([
      transition(cookies.KITCHEN!, id, { to: "PREPARING", version, origin: "KITCHEN" }),
      transition(cookies.KITCHEN2!, id, { to: "PREPARING", version, origin: "KITCHEN" }),
    ]);
    // Mismo destino: la segunda ve el estado ya aplicado → éxito sin cambios (no duplica).
    const bodies = [await a.json(), await b.json()];
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(bodies.map((body) => body.changed).sort()).toEqual([false, true]);

    // Destinos distintos con la misma versión: una gana y la otra recibe 409.
    const v2 = bodies.find((body) => body.changed).order.version;
    const [ready, cancel] = await Promise.all([
      transition(cookies.KITCHEN!, id, { to: "READY", version: v2 }),
      transition(cookies.ADMIN!, id, { to: "CANCELLED", version: v2, reason: "Prueba" }),
    ]);
    const statuses = [ready.status, cancel.status].sort();
    expect(statuses).toEqual([200, 409]);
    const conflict = ready.status === 409 ? await ready.json() : await cancel.json();
    expect(conflict.error).toMatchObject({ code: "VERSION_CONFLICT", details: { currentStatus: expect.any(String), currentVersion: expect.any(Number) } });
  });

  it("transiciones: Origin ajeno 403, KITCHEN no cancela, transición inválida 422", async () => {
    const { id } = await (await newOrder(cookies.ADMIN!)).json();
    const { version } = await (await routes.getOrder!(request(`/api/orders/${id}`, { cookie: cookies.ADMIN }), ctx({ id: String(id) }))).json();
    expect((await transition(cookies.KITCHEN!, id, { to: "PREPARING", version }, "https://evil.example")).status).toBe(403);
    expect((await transition(cookies.KITCHEN!, id, { to: "CANCELLED", version, reason: "x" })).status).toBe(403);
    const invalid = await transition(cookies.KITCHEN!, id, { to: "PICKED_UP", version });
    expect(invalid.status).toBe(422);
    expect((await invalid.json()).error.code).toBe("INVALID_TRANSITION");
    expect((await transition(cookies.KITCHEN!, 999_999_999, { to: "PREPARING", version: 1 })).status).toBe(404);
  });

  it("cotización, cobro, edición e historial del cliente por API", async () => {
    const quote = await routes.quote!(
      request("/api/orders/quote", { method: "POST", cookie: cookies.ATTENTION, body: { deliveryType: "PICKUP", paymentMethod: "CASH", items: [{ productId, quantity: 2, unitPriceCents: 1 }] } }),
      ctx(),
    );
    expect(await quote.json()).toMatchObject({ totalCents: 600000 });

    const { id } = await (await newOrder(cookies.ATTENTION!, false)).json();
    const detail = await (await routes.getOrder!(request(`/api/orders/${id}`, { cookie: cookies.ATTENTION }), ctx({ id: String(id) }))).json();
    const patched = await routes.patchOrder!(
      request(`/api/orders/${id}`, {
        method: "PATCH",
        cookie: cookies.ATTENTION,
        body: { deliveryType: "PICKUP", paymentMethod: "CASH", items: [{ productId, quantity: 3 }], version: detail.version },
      }),
      ctx({ id: String(id) }),
    );
    expect(patched.status).toBe(200);
    const pay = await routes.payment!(
      request(`/api/orders/${id}/payments`, { method: "POST", cookie: cookies.ATTENTION, body: { amountCents: 900000, paymentMethod: "CASH" } }),
      ctx({ id: String(id) }),
    );
    expect(pay.status).toBe(201);
    expect(await pay.json()).toMatchObject({ paymentStatus: "PAID", paidCents: 900000 });

    const history = await (await routes.customerOrders!(request(`/api/customers/${customerId}/orders`, { cookie: cookies.ATTENTION }), ctx({ id: String(customerId) }))).json();
    expect(history.items.map((o: { id: number }) => o.id)).toContain(id);
    expect(history.stats.ordersCount).toBeGreaterThan(0);
  });
});
