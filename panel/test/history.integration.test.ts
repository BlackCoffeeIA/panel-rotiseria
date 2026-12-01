import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPool } from "@/lib/db/pool";
import { getRedis } from "@/lib/redis/client";
import { businessDay } from "@/lib/business-days";
import { findOrderDetail, listOrderHistory, listStatusChanges, type StatusChangeFilters } from "@/lib/repositories/orders";
import { createOrder, transitionOrder, type Actor } from "@/lib/services/orders";
import { parseCreateOrderInput, parseTransitionInput } from "@/lib/validation/orders";
import { closeTestDb, createTestUser, INTEGRATION_ENABLED, testDb } from "./helpers";

// Solo letras: la búsqueda trata los dígitos como número de pedido o teléfono y podría cruzarse con otros tests.
const letters = () => Array.from({ length: 8 }, () => String.fromCharCode(97 + randomInt(26))).join("");

describe.skipIf(!INTEGRATION_ENABLED)("historial (integración)", () => {
  let admin: Actor;
  let attention: Actor;
  const tag = `Historial ${letters()}`;
  const today = businessDay(new Date());
  const ids = { delivered: 0, cancelled: 0, active: 0, old: 0 };
  const orderFilters = { from: today, to: today, status: null, deliveryType: null, q: tag };
  const page = { limit: 25, offset: 0 };

  beforeAll(async () => {
    admin = await createTestUser("ADMIN");
    attention = await createTestUser("ATTENTION");
    const product = await testDb().query<{ id: string }>(
      `INSERT INTO products (category_id, product_type, name, base_price_cents, is_available)
       VALUES ((SELECT id FROM categories WHERE slug = 'pizzas'), 'SIMPLE', $1, 500000, true) RETURNING id`,
      [`Fugazza ${letters()}`],
    );
    const customer = await testDb().query<{ id: string }>("INSERT INTO customers (full_name, phone_e164) VALUES ($1, $2) RETURNING id", [
      tag,
      `+54911${randomInt(10_000_000, 99_999_999)}`,
    ]);
    const create = (quantity: number) =>
      createOrder(
        parseCreateOrderInput({ customerId: Number(customer.rows[0]!.id), deliveryType: "PICKUP", paymentMethod: "CASH", confirm: true, items: [{ productId: Number(product.rows[0]!.id), quantity }] }),
        attention,
      );

    ids.delivered = (await create(1)).id;
    let version = (await findOrderDetail(ids.delivered))!.version;
    for (const to of ["PREPARING", "READY", "PICKED_UP"] as const) {
      version = (await transitionOrder(ids.delivered, parseTransitionInput({ to, version, origin: "PANEL" }), admin)).order.version;
    }
    ids.cancelled = (await create(2)).id;
    await transitionOrder(ids.cancelled, parseTransitionInput({ to: "CANCELLED", version: (await findOrderDetail(ids.cancelled))!.version, reason: "Prueba historial" }), admin);
    ids.active = (await create(3)).id;

    // Pedido "viejo": 2025-01-05 02:30 UTC = 2025-01-04 23:30 en Buenos Aires (cuenta para el 4, no para el 5).
    ids.old = (await create(4)).id;
    await testDb().query("UPDATE orders SET created_at = '2025-01-05T02:30:00Z' WHERE id = $1", [ids.old]);
    await testDb().query(
      "INSERT INTO order_status_history (order_id, from_status, to_status, actor_user_id, origin, created_at) VALUES ($1, 'CONFIRMED', 'PREPARING', NULL, 'BOT', '2025-01-04T15:00:00Z')",
      [ids.old],
    );
  });

  afterAll(async () => {
    await closeTestDb();
    await getPool().end();
    getRedis().disconnect();
  });

  it("lista pedidos del período con totales que no suman cancelados", async () => {
    const result = await listOrderHistory(orderFilters, page);
    expect(result.items.map((order) => order.id)).toEqual([ids.active, ids.cancelled, ids.delivered]);
    expect(result).toMatchObject({ total: 3, cancelledCount: 1, amountCents: 500_000 + 1_500_000 });
    expect(result.items[2]).toMatchObject({ status: "PICKED_UP", customerName: tag, items: [{ quantity: 1 }] });
  });

  it("filtra por resultado y por tipo de entrega", async () => {
    const ofStatus = async (status: "FINISHED" | "CANCELLED" | "ACTIVE" | "DELIVERED") => (await listOrderHistory({ ...orderFilters, status }, page)).items.map((o) => o.id);
    expect(await ofStatus("FINISHED")).toEqual([ids.delivered]);
    expect(await ofStatus("CANCELLED")).toEqual([ids.cancelled]);
    expect(await ofStatus("ACTIVE")).toEqual([ids.active]);
    expect(await ofStatus("DELIVERED")).toEqual([]);
    expect((await listOrderHistory({ ...orderFilters, deliveryType: "DELIVERY" }, page)).total).toBe(0);
  });

  it("respeta los límites del día en la hora de Buenos Aires", async () => {
    const day = async (d: string) => (await listOrderHistory({ ...orderFilters, from: d, to: d }, page)).items.map((o) => o.id);
    expect(await day("2025-01-04")).toEqual([ids.old]);
    expect(await day("2025-01-05")).toEqual([]);
    expect((await listOrderHistory({ ...orderFilters, from: "2025-01-01", to: today }, page)).total).toBe(4);
  });

  it("pagina sin cambiar el total", async () => {
    const second = await listOrderHistory(orderFilters, { limit: 2, offset: 2 });
    expect(second.total).toBe(3);
    expect(second.items.map((o) => o.id)).toEqual([ids.delivered]);
  });

  it("auditoría: cambios de estado con quién, origen y motivo", async () => {
    const changes = await listStatusChanges({ from: today, to: today, change: null, actor: null, q: tag }, { limit: 100, offset: 0 });
    // 4 altas confirmadas hoy (creado + confirmado = 2 filas c/u; al pedido "viejo" solo se le movió la fecha del pedido)
    // + 3 avances + 1 cancelación.
    expect(changes.total).toBe(4 * 2 + 3 + 1);
    const cancel = changes.items.find((entry) => entry.toStatus === "CANCELLED")!;
    expect(cancel).toMatchObject({ orderId: ids.cancelled, fromStatus: "CONFIRMED", actorName: "Prueba ADMIN", origin: "PANEL", reason: "Prueba historial", customerName: tag });
    expect(changes.items[0]!.createdAt >= changes.items.at(-1)!.createdAt).toBe(true);
  });

  it("auditoría: filtra por persona, bot y tipo de cambio", async () => {
    const base: StatusChangeFilters = { from: today, to: today, change: null, actor: null, q: tag };
    const count = async (extra: Partial<StatusChangeFilters>) => (await listStatusChanges({ ...base, ...extra }, page)).total;
    expect(await count({ actor: { kind: "USER", userId: admin.id } })).toBe(4);
    expect(await count({ actor: { kind: "USER", userId: attention.id } })).toBe(8);
    expect(await count({ change: "CREATED" })).toBe(4);
    expect(await count({ change: "CANCELLED", actor: { kind: "USER", userId: attention.id } })).toBe(0);
    expect(await count({ actor: { kind: "BOT" } })).toBe(0);
    const old = await listStatusChanges({ ...base, from: "2025-01-04", to: "2025-01-04", actor: { kind: "BOT" } }, page);
    expect(old.items).toMatchObject([{ orderId: ids.old, actorName: null, origin: "BOT", toStatus: "PREPARING" }]);
    expect(await count({ from: "2025-01-04", to: "2025-01-04", actor: { kind: "SYSTEM" } })).toBe(0);
  });
});
