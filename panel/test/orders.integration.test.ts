import { randomBytes, randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPool, withTransaction } from "@/lib/db/pool";
import { getRedis } from "@/lib/redis/client";
import { customerStats, findCustomerDetail, listCustomers } from "@/lib/repositories/customers";
import { findOrderDetail, kitchenBoard, listOrders, orderSummary } from "@/lib/repositories/orders";
import { insertOutboxEvent } from "@/lib/repositories/outbox";
import { createOrder, quoteOrder, recordPayment, transitionOrder, updateOrder, type Actor } from "@/lib/services/orders";
import { parseCreateOrderInput, parseQuoteInput, parseTransitionInput, parseUpdateOrderInput } from "@/lib/validation/orders";
import { closeTestDb, createTestUser, INTEGRATION_ENABLED, testDb } from "./helpers";

const tag = () => randomBytes(3).toString("hex");

async function insertProduct(name: string, priceCents: number, options: { type?: "SIMPLE" | "COMBO"; available?: boolean } = {}) {
  const result = await testDb().query<{ id: string }>(
    `INSERT INTO products (category_id, product_type, name, base_price_cents, is_available)
     VALUES ((SELECT id FROM categories WHERE slug = 'pizzas'), $1, $2, $3, $4) RETURNING id`,
    [options.type ?? "SIMPLE", name, priceCents, options.available ?? true],
  );
  return Number(result.rows[0]!.id);
}

async function insertOption(table: "product_variants" | "product_extras", productId: number, name: string, priceCents: number, available = true) {
  const result = await testDb().query<{ id: string }>(
    `INSERT INTO ${table} (product_id, name, price_cents, is_available) VALUES ($1, $2, $3, $4) RETURNING id`,
    [productId, name, priceCents, available],
  );
  return Number(result.rows[0]!.id);
}

async function outboxEvents(orderId: number) {
  const result = await testDb().query<{ event_type: string; idempotency_key: string; payload: Record<string, unknown> }>(
    "SELECT event_type, idempotency_key, payload FROM outbox_events WHERE aggregate_type = 'order' AND aggregate_id = $1 ORDER BY id",
    [orderId],
  );
  return result.rows;
}

async function historyCount(orderId: number) {
  const result = await testDb().query<{ n: string }>("SELECT count(*) AS n FROM order_status_history WHERE order_id = $1", [orderId]);
  return Number(result.rows[0]!.n);
}

describe.skipIf(!INTEGRATION_ENABLED)("pedidos (integración)", () => {
  let admin: Actor;
  let attention: Actor;
  let kitchen: Actor;
  let customerId = 0;
  let zoneId = 0;
  const p = { pizza: 0, grande: 0, chica: 0, aceitunas: 0, coca: 0, combo: 0, sinStock: 0, otraPizza: 0, extraAjeno: 0 };

  const pickup = (items: unknown[], extra: Record<string, unknown> = {}) =>
    parseCreateOrderInput({ customerId, deliveryType: "PICKUP", paymentMethod: "CASH", items, ...extra });

  beforeAll(async () => {
    admin = await createTestUser("ADMIN");
    attention = await createTestUser("ATTENTION");
    kitchen = await createTestUser("KITCHEN");
    const t = tag();
    p.pizza = await insertProduct(`Muzzarella ${t}`, 850_000);
    p.grande = await insertOption("product_variants", p.pizza, "Grande", 1_100_000);
    p.chica = await insertOption("product_variants", p.pizza, "Chica", 700_000, false);
    p.aceitunas = await insertOption("product_extras", p.pizza, "Aceitunas", 50_000);
    p.coca = await insertProduct(`Coca ${t}`, 300_000);
    p.combo = await insertProduct(`Promo ${t}`, 1_300_000, { type: "COMBO" });
    await testDb().query(
      `INSERT INTO product_combo_items (combo_product_id, item_product_id, item_variant_id, quantity, sort_order)
       VALUES ($1, $2, $3, 1, 0), ($1, $4, NULL, 2, 1)`,
      [p.combo, p.pizza, p.grande, p.coca],
    );
    p.sinStock = await insertProduct(`Sin stock ${t}`, 100_000, { available: false });
    p.otraPizza = await insertProduct(`Otra ${t}`, 900_000);
    p.extraAjeno = await insertOption("product_extras", p.otraPizza, "Rúcula", 70_000);
    const zone = await testDb().query<{ id: string }>(
      "INSERT INTO delivery_zones (name, fee_cents, estimated_minutes) VALUES ($1, 150000, 30) RETURNING id",
      [`Zona ${t}`],
    );
    zoneId = Number(zone.rows[0]!.id);
    const customer = await testDb().query<{ id: string }>(
      "INSERT INTO customers (full_name, phone_e164) VALUES ($1, $2) RETURNING id",
      [`María Test ${t}`, `+54911${randomInt(10_000_000, 99_999_999)}`],
    );
    customerId = Number(customer.rows[0]!.id);
  });

  afterAll(async () => {
    await closeTestDb();
    await getPool().end();
    getRedis().disconnect();
  });

  it("calcula precios y totales en el servidor e ignora precios del cliente", async () => {
    const input = pickup([
      { productId: p.pizza, variantId: p.grande, quantity: 2, extraIds: [p.aceitunas], unitPriceCents: 1 },
      { productId: p.coca, quantity: 1, priceCents: 1 },
    ]);
    const { id, number, status } = await createOrder(input, attention);
    expect(status).toBe("NEW");
    expect(number).toBeGreaterThanOrEqual(1001);
    const order = (await findOrderDetail(id))!;
    expect(order.subtotalCents).toBe((1_100_000 + 50_000) * 2 + 300_000);
    expect(order.deliveryFeeCents).toBe(0);
    expect(order.totalCents).toBe(2_600_000);
    expect(order.items[0]).toMatchObject({ productName: expect.stringContaining("Muzzarella"), variantName: "Grande", unitPriceCents: 1_100_000, extrasUnitCents: 50_000, lineTotalCents: 2_300_000 });
    expect(order.items[0]!.extras).toEqual([{ extraId: p.aceitunas, name: "Aceitunas", priceCents: 50_000 }]);
    expect(order.history).toMatchObject([{ fromStatus: null, toStatus: "NEW", origin: "PANEL" }]);
    expect(await outboxEvents(id)).toMatchObject([{ event_type: "order.created", idempotency_key: `order:${id}:created` }]);
  });

  it("la cotización coincide con el alta y no guarda nada", async () => {
    const before = await testDb().query("SELECT count(*) FROM orders");
    const quote = await quoteOrder(parseQuoteInput({ deliveryType: "DELIVERY", zoneId, address: { street: "X" }, paymentMethod: "CASH", items: [{ productId: p.coca, quantity: 3 }] }));
    expect(quote).toMatchObject({ subtotalCents: 900_000, deliveryFeeCents: 150_000, totalCents: 1_050_000 });
    expect((await testDb().query("SELECT count(*) FROM orders")).rows).toEqual(before.rows);
  });

  it("DELIVERY con las zonas apagadas: no pide zona y el envío es sin cargo", async () => {
    const db = testDb();
    await db.query("UPDATE business_settings SET delivery_zones_enabled = false");
    try {
      const quote = await quoteOrder(parseQuoteInput({ deliveryType: "DELIVERY", address: { street: "X" }, paymentMethod: "CASH", items: [{ productId: p.coca, quantity: 1 }] }));
      expect(quote).toMatchObject({ subtotalCents: 300_000, deliveryFeeCents: 0, totalCents: 300_000 });
      // Una zona enviada igual se ignora: no se cobra envío.
      const withZone = await quoteOrder(parseQuoteInput({ deliveryType: "DELIVERY", zoneId, address: { street: "X" }, paymentMethod: "CASH", items: [{ productId: p.coca, quantity: 1 }] }));
      expect(withZone.deliveryFeeCents).toBe(0);
      const { id } = await createOrder(
        parseCreateOrderInput({ customerId, deliveryType: "DELIVERY", paymentMethod: "CASH", address: { street: "Sin zona 1" }, items: [{ productId: p.coca, quantity: 1 }] }),
        attention,
      );
      expect(await findOrderDetail(id)).toMatchObject({ deliveryFeeCents: 0, deliveryZoneId: null });
    } finally {
      await db.query("UPDATE business_settings SET delivery_zones_enabled = true");
    }
    // Con las zonas encendidas la zona vuelve a ser obligatoria.
    await expect(
      quoteOrder(parseQuoteInput({ deliveryType: "DELIVERY", address: { street: "X" }, paymentMethod: "CASH", items: [{ productId: p.coca, quantity: 1 }] })),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", details: { fields: { zoneId: expect.any(String) } } });
  });

  it("DELIVERY: costo de la zona, snapshot de dirección y opción de guardarla en el cliente", async () => {
    const { id } = await createOrder(
      parseCreateOrderInput({
        customerId,
        deliveryType: "DELIVERY",
        paymentMethod: "TRANSFER",
        zoneId,
        address: { street: "Av. Test 123", details: "2B", deliveryInstructions: "Timbre roto" },
        saveAddress: true,
        items: [{ productId: p.coca, quantity: 1 }],
      }),
      attention,
    );
    const order = (await findOrderDetail(id))!;
    expect(order).toMatchObject({ deliveryFeeCents: 150_000, totalCents: 450_000, deliveryAddress: "Av. Test 123, 2B", deliveryInstructions: "Timbre roto", deliveryZoneId: zoneId });
    const saved = await testDb().query("SELECT street, zone_id, is_default FROM customer_addresses WHERE customer_id = $1", [customerId]);
    expect(saved.rows).toEqual([{ street: "Av. Test 123", zone_id: String(zoneId), is_default: true }]);
  });

  it("combo: guarda la composición para cocina", async () => {
    const { id } = await createOrder(pickup([{ productId: p.combo, quantity: 1 }]), admin);
    const order = (await findOrderDetail(id))!;
    expect(order.items[0]).toMatchObject({ productType: "COMBO", unitPriceCents: 1_300_000 });
    expect(order.items[0]!.comboComponents).toEqual([
      { name: expect.stringContaining("Muzzarella"), variantName: "Grande", quantity: 1 },
      { name: expect.stringContaining("Coca"), variantName: null, quantity: 2 },
    ]);
  });

  it("snapshot: cambiar el precio o el nombre del producto no altera pedidos existentes", async () => {
    const { id } = await createOrder(pickup([{ productId: p.otraPizza, quantity: 1 }]), admin);
    await testDb().query("UPDATE products SET base_price_cents = 999999, name = name || ' (nuevo)' WHERE id = $1", [p.otraPizza]);
    const order = (await findOrderDetail(id))!;
    expect(order.items[0]).toMatchObject({ unitPriceCents: 900_000, productName: expect.not.stringContaining("(nuevo)") });
    expect(order.totalCents).toBe(900_000);
  });

  it("rechaza productos, tamaños y extras no disponibles o ajenos", async () => {
    await expect(createOrder(pickup([{ productId: p.sinStock, quantity: 1 }]), admin)).rejects.toMatchObject({ code: "PRODUCT_UNAVAILABLE", status: 422 });
    await expect(createOrder(pickup([{ productId: p.pizza, variantId: p.chica, quantity: 1 }]), admin)).rejects.toMatchObject({ code: "PRODUCT_UNAVAILABLE" });
    await expect(createOrder(pickup([{ productId: p.pizza, quantity: 1 }]), admin)).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      details: { fields: { "items.0.variantId": expect.any(String) } },
    });
    await expect(createOrder(pickup([{ productId: p.pizza, variantId: p.grande, quantity: 1, extraIds: [p.extraAjeno] }]), admin)).rejects.toMatchObject({
      details: { fields: { "items.0.extraIds": expect.any(String) } },
    });
    await expect(createOrder(pickup([{ productId: 999_999_999, quantity: 1 }]), admin)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(createOrder(pickup([{ productId: p.coca, quantity: 1 }], { paymentMethod: "CARD" }), admin)).rejects.toMatchObject({
      details: { fields: { paymentMethod: expect.any(String) } },
    });
  });

  it("respeta el pedido mínimo configurado", async () => {
    await testDb().query("UPDATE business_settings SET min_order_cents = 500000 WHERE id = 1");
    try {
      await expect(createOrder(pickup([{ productId: p.coca, quantity: 1 }]), admin)).rejects.toMatchObject({ code: "MIN_ORDER", status: 422 });
    } finally {
      await testDb().query("UPDATE business_settings SET min_order_cents = 0 WHERE id = 1");
    }
  });

  it("recorrido completo con historial y un evento por cambio de estado", async () => {
    const { id, status } = await createOrder(pickup([{ productId: p.coca, quantity: 1 }], { confirm: true }), attention);
    expect(status).toBe("CONFIRMED");
    let version = (await findOrderDetail(id))!.version;
    for (const to of ["PREPARING", "READY", "PICKED_UP"] as const) {
      const result = await transitionOrder(id, parseTransitionInput({ to, version, origin: "KITCHEN" }), kitchen);
      expect(result).toMatchObject({ changed: true, order: { status: to } });
      version = result.order.version;
    }
    const order = (await findOrderDetail(id))!;
    expect(order.history.map((h) => h.toStatus)).toEqual(["NEW", "CONFIRMED", "PREPARING", "READY", "PICKED_UP"]);
    expect(order.history.slice(2).every((h) => h.origin === "KITCHEN")).toBe(true);
    expect((await outboxEvents(id)).map((e) => e.idempotency_key)).toEqual([
      `order:${id}:created`,
      `order:${id}:status:CONFIRMED`,
      `order:${id}:status:PREPARING`,
      `order:${id}:status:READY`,
      `order:${id}:status:PICKED_UP`,
    ]);
    // El payload no lleva datos personales.
    const payload = (await outboxEvents(id))[3]!.payload;
    expect(Object.keys(payload).sort()).toEqual(["deliveryType", "from", "number", "orderId", "to"]);
  });

  it("repetir la misma transición (doble toque) no duplica historial ni eventos", async () => {
    const { id } = await createOrder(pickup([{ productId: p.coca, quantity: 1 }], { confirm: true }), admin);
    const v = (await findOrderDetail(id))!.version;
    const first = await transitionOrder(id, parseTransitionInput({ to: "PREPARING", version: v }), kitchen);
    const history = await historyCount(id);
    const events = (await outboxEvents(id)).length;
    // Segundo toque con la versión vieja: éxito sin cambios.
    const second = await transitionOrder(id, parseTransitionInput({ to: "PREPARING", version: v }), kitchen);
    expect(first.changed).toBe(true);
    expect(second).toEqual({ changed: false, order: { id, status: "PREPARING", version: first.order.version } });
    expect(await historyCount(id)).toBe(history);
    expect((await outboxEvents(id)).length).toBe(events);
  });

  it("concurrencia: dos tablets con la misma versión → una gana y la otra recibe 409", async () => {
    const { id } = await createOrder(pickup([{ productId: p.coca, quantity: 1 }], { confirm: true }), admin);
    const order = (await findOrderDetail(id))!;
    await transitionOrder(id, parseTransitionInput({ to: "PREPARING", version: order.version }), kitchen);
    const version = (await findOrderDetail(id))!.version;
    // Tablet A marca "listo" y tablet B cancela, al mismo tiempo y con la misma versión.
    const results = await Promise.allSettled([
      transitionOrder(id, parseTransitionInput({ to: "READY", version }), kitchen),
      transitionOrder(id, parseTransitionInput({ to: "CANCELLED", version, reason: "Prueba" }), admin),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toMatchObject({ code: "VERSION_CONFLICT", status: 409, details: { currentStatus: expect.any(String) } });
    expect(await historyCount(id)).toBe(4); // NEW, CONFIRMED, PREPARING + una sola transición ganadora
  });

  it("valida transiciones: tipo de entrega, permisos de cocina y motivo de cancelación", async () => {
    const { id } = await createOrder(pickup([{ productId: p.coca, quantity: 1 }]), admin);
    let version = (await findOrderDetail(id))!.version;
    await expect(transitionOrder(id, parseTransitionInput({ to: "CONFIRMED", version }), kitchen)).rejects.toMatchObject({ status: 403 });
    await expect(transitionOrder(id, parseTransitionInput({ to: "READY", version }), admin)).rejects.toMatchObject({ code: "INVALID_TRANSITION", status: 422 });
    await expect(transitionOrder(id, parseTransitionInput({ to: "CANCELLED", version }), admin)).rejects.toMatchObject({
      details: { fields: { reason: expect.any(String) } },
    });
    version = (await transitionOrder(id, parseTransitionInput({ to: "CONFIRMED", version }), admin)).order.version;
    version = (await transitionOrder(id, parseTransitionInput({ to: "PREPARING", version }), kitchen)).order.version;
    version = (await transitionOrder(id, parseTransitionInput({ to: "READY", version }), kitchen)).order.version;
    await expect(transitionOrder(id, parseTransitionInput({ to: "OUT_FOR_DELIVERY", version }), admin)).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    await expect(transitionOrder(id, parseTransitionInput({ to: "CANCELLED", version, reason: "x" }), kitchen)).rejects.toMatchObject({ status: 403 });
    const cancelled = await transitionOrder(id, parseTransitionInput({ to: "CANCELLED", version, reason: "Cliente no vino" }), attention);
    expect(cancelled.changed).toBe(true);
    const order = (await findOrderDetail(id))!;
    expect(order).toMatchObject({ status: "CANCELLED", cancelReason: "Cliente no vino" });
    expect(order.history.at(-1)).toMatchObject({ toStatus: "CANCELLED", reason: "Cliente no vino" });
  });

  it("outbox en la misma transacción: si la transacción falla no queda ningún evento ni cambio", async () => {
    // 1) Mecanismo: el evento se escribe con el cliente de la transacción y se deshace con ella.
    const key = `test:rollback:${tag()}`;
    await expect(
      withTransaction(async (client) => {
        await insertOutboxEvent({ eventType: "order.test", aggregateType: "order", aggregateId: 0, idempotencyKey: key, payload: {} }, client);
        throw new Error("falla simulada");
      }),
    ).rejects.toThrow("falla simulada");
    expect((await testDb().query("SELECT 1 FROM outbox_events WHERE idempotency_key = $1", [key])).rowCount).toBe(0);

    // 2) Servicio: una transición que falla a mitad de camino (actor inexistente) no deja estado, historial ni evento.
    const { id } = await createOrder(pickup([{ productId: p.coca, quantity: 1 }]), admin);
    const before = (await findOrderDetail(id))!;
    await expect(transitionOrder(id, parseTransitionInput({ to: "CONFIRMED", version: before.version }), { id: 999_999_999, role: "ADMIN" })).rejects.toThrow();
    const after = (await findOrderDetail(id))!;
    expect(after.status).toBe("NEW");
    expect(after.version).toBe(before.version);
    expect(after.history).toHaveLength(1);
    expect((await outboxEvents(id)).map((e) => e.event_type)).toEqual(["order.created"]);
  });

  it("edición: recalcula totales, exige versión, solo en NEW/CONFIRMED y sin cobros", async () => {
    const { id } = await createOrder(pickup([{ productId: p.coca, quantity: 1 }]), attention);
    const v1 = (await findOrderDetail(id))!.version;
    const edit = (version: number, quantity: number) =>
      parseUpdateOrderInput({ deliveryType: "PICKUP", paymentMethod: "CASH", kitchenNotes: "Sin hielo", items: [{ productId: p.coca, quantity }], version });
    const v2 = await updateOrder(id, edit(v1, 2), v1, attention);
    expect(v2).toBe(v1 + 1);
    expect((await findOrderDetail(id))!).toMatchObject({ totalCents: 600_000, kitchenNotes: "Sin hielo" });
    await expect(updateOrder(id, edit(v1, 3), v1, attention)).rejects.toMatchObject({ code: "VERSION_CONFLICT", status: 409 });
    expect((await outboxEvents(id)).map((e) => e.event_type)).toContain("order.updated");

    await recordPayment(id, { amountCents: 100_000, paymentMethod: "CASH", reference: "" }, attention.id);
    await expect(updateOrder(id, edit(v2, 3), v2, attention)).rejects.toMatchObject({ code: "ORDER_HAS_PAYMENTS" });

    const other = await createOrder(pickup([{ productId: p.coca, quantity: 1 }], { confirm: true }), admin);
    let version = (await findOrderDetail(other.id))!.version;
    version = (await transitionOrder(other.id, parseTransitionInput({ to: "PREPARING", version }), kitchen)).order.version;
    await expect(updateOrder(other.id, edit(version, 2), version, admin)).rejects.toMatchObject({ code: "ORDER_NOT_EDITABLE" });
  });

  it("cobros: parciales, PAID al completar el total, sin exceder el saldo; independiente del estado", async () => {
    const { id } = await createOrder(pickup([{ productId: p.coca, quantity: 2 }]), attention);
    const partial = await recordPayment(id, { amountCents: 200_000, paymentMethod: "CASH", reference: "" }, attention.id);
    expect(partial).toMatchObject({ paidCents: 200_000, paymentStatus: "UNPAID" });
    await expect(recordPayment(id, { amountCents: 500_000, paymentMethod: "CASH", reference: "" }, attention.id)).rejects.toMatchObject({
      details: { fields: { amountCents: expect.any(String) } },
    });
    const full = await recordPayment(id, { amountCents: 400_000, paymentMethod: "TRANSFER", reference: "op 123" }, admin.id);
    expect(full).toMatchObject({ paidCents: 600_000, paymentStatus: "PAID" });
    await expect(recordPayment(id, { amountCents: 1, paymentMethod: "CASH", reference: "" }, admin.id)).rejects.toMatchObject({ code: "ALREADY_PAID" });
    const order = (await findOrderDetail(id))!;
    expect(order.status).toBe("NEW"); // el pago no cambia el estado de preparación
    expect(order.payments.map((pay) => [pay.amountCents, pay.paymentMethod])).toEqual([[200_000, "CASH"], [400_000, "TRANSFER"]]);
    expect((await outboxEvents(id)).filter((e) => e.event_type === "order.payment_recorded")).toHaveLength(2);

    const cancelled = await createOrder(pickup([{ productId: p.coca, quantity: 1 }]), attention);
    const v = (await findOrderDetail(cancelled.id))!.version;
    await transitionOrder(cancelled.id, parseTransitionInput({ to: "CANCELLED", version: v, reason: "Duplicado" }), attention);
    await expect(recordPayment(cancelled.id, { amountCents: 1, paymentMethod: "CASH", reference: "" }, admin.id)).rejects.toMatchObject({ code: "ORDER_CANCELLED" });
  });

  it("tablero de cocina: proyección reducida para KITCHEN", async () => {
    const { id } = await createOrder(
      parseCreateOrderInput({
        customerId,
        deliveryType: "DELIVERY",
        paymentMethod: "CASH",
        zoneId,
        address: { street: "Calle Privada 1" },
        kitchenNotes: "Bien cocida",
        confirm: true,
        items: [{ productId: p.pizza, variantId: p.grande, quantity: 1, extraIds: [p.aceitunas] }],
      }),
      attention,
    );
    const reduced = (await kitchenBoard({ full: false })).find((o) => o.id === id)!;
    expect(reduced).toMatchObject({ status: "CONFIRMED", customerFirstName: "María", kitchenNotes: "Bien cocida" });
    expect(reduced.items[0]).toEqual({ quantity: 1, productName: expect.any(String), variantName: "Grande", extras: ["Aceitunas"], comboComponents: null });
    const serialized = JSON.stringify(reduced);
    expect(serialized).not.toContain("Calle Privada");
    expect(serialized).not.toContain("+54911");
    expect(reduced).not.toHaveProperty("totalCents");
    expect(reduced).not.toHaveProperty("contact");
    expect(reduced).not.toHaveProperty("paymentStatus");

    const full = (await kitchenBoard({ full: true })).find((o) => o.id === id)!;
    expect(full.contact).toMatchObject({ address: "Calle Privada 1" });
    expect(full.totalCents).toBeGreaterThan(0);
    // Los NEW no se muestran en cocina.
    const fresh = await createOrder(pickup([{ productId: p.coca, quantity: 1 }]), admin);
    expect((await kitchenBoard({ full: false })).some((o) => o.id === fresh.id)).toBe(false);
  });

  it("listado, búsqueda, resumen y estadísticas del cliente", async () => {
    const { id, number } = await createOrder(pickup([{ productId: p.coca, quantity: 1 }]), admin);
    expect((await listOrders({ q: String(number) }, 50)).map((o) => o.id)).toContain(id);
    expect((await listOrders({ q: "María Test" }, 200)).some((o) => o.id === id)).toBe(true);
    expect((await listOrders({ status: "NEW", deliveryType: "PICKUP" }, 200)).every((o) => o.status === "NEW" && o.deliveryType === "PICKUP")).toBe(true);
    const summary = await orderSummary();
    expect(summary.byStatus.NEW).toBeGreaterThan(0);
    expect(summary.todayCount).toBeGreaterThan(0);

    const stats = (await findCustomerDetail(customerId))!;
    expect(stats.ordersCount).toBeGreaterThan(5);
    // Total gastado = solo completados (el retiro de 1 Coca del recorrido completo).
    expect(stats.totalSpentCents).toBe(300_000);
    expect(stats.lastOrderAt).not.toBeNull();
    const listed = await listCustomers({ q: "María Test", limit: 50, offset: 0 });
    expect(listed.items.find((c) => c.id === customerId)).toMatchObject({ ordersCount: stats.ordersCount, totalSpentCents: 300_000 });
    const kpis = await customerStats();
    expect(kpis.totalOrders).toBeGreaterThanOrEqual(stats.ordersCount);
    expect(kpis.recurringPercent).toBeGreaterThan(0);
  });
});
