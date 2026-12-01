import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPool } from "@/lib/db/pool";
import { getRedis } from "@/lib/redis/client";
import { findOrderDetail } from "@/lib/repositories/orders";
import { ordersByHour, reportTotals, salesByCategory, salesSeries, topProducts } from "@/lib/repositories/reports";
import { createOrder, transitionOrder, type Actor } from "@/lib/services/orders";
import { parseCreateOrderInput, parseTransitionInput } from "@/lib/validation/orders";
import { closeTestDb, createTestUser, INTEGRATION_ENABLED, testDb } from "./helpers";

// Los reportes son globales (no se filtran por cliente): se usan días de 2024 que ningún otro test toca.
const DAY1 = "2024-03-10";
const DAY2 = "2024-03-11";
const RANGE = { from: DAY1, to: DAY2 };

describe.skipIf(!INTEGRATION_ENABLED)("reportes (integración)", () => {
  let attention: Actor;
  const p = { pizza: 0, coca: 0 };
  const customers: number[] = [];

  async function order(customer: number, items: { productId: number; quantity: number }[], createdAt: string, delivery = false) {
    const { id } = await createOrder(
      parseCreateOrderInput({
        customerId: customer,
        deliveryType: delivery ? "DELIVERY" : "PICKUP",
        paymentMethod: "CASH",
        confirm: true,
        items,
        ...(delivery ? { zoneId: await zone(), address: { street: "Calle 1" } } : {}),
      }),
      attention,
    );
    await testDb().query("UPDATE orders SET created_at = $2, confirmed_at = $2 WHERE id = $1", [id, createdAt]);
    return id;
  }

  let zoneId = 0;
  async function zone() {
    if (!zoneId) {
      const result = await testDb().query<{ id: string }>("INSERT INTO delivery_zones (name, fee_cents, estimated_minutes) VALUES ($1, 100000, 30) RETURNING id", [`Zona reportes ${randomInt(1e9)}`]);
      zoneId = Number(result.rows[0]!.id);
    }
    return zoneId;
  }

  beforeAll(async () => {
    attention = await createTestUser("ATTENTION");
    const insert = async (slug: string, name: string, price: number) =>
      Number(
        (
          await testDb().query<{ id: string }>(
            `INSERT INTO products (category_id, product_type, name, base_price_cents, is_available)
             VALUES ((SELECT id FROM categories WHERE slug = $1), 'SIMPLE', $2, $3, true) RETURNING id`,
            [slug, `${name} ${randomInt(1e9)}`, price],
          )
        ).rows[0]!.id,
      );
    p.pizza = await insert("pizzas", "Pizza reportes", 1_000_000);
    p.coca = await insert("bebidas", "Coca reportes", 300_000);
    for (let i = 0; i < 3; i++) {
      const result = await testDb().query<{ id: string }>("INSERT INTO customers (full_name, phone_e164) VALUES ($1, $2) RETURNING id", [
        `Cliente reportes ${i}`,
        `+54911${randomInt(10_000_000, 99_999_999)}`,
      ]);
      customers.push(Number(result.rows[0]!.id));
    }

    // Día 1 (hora de Buenos Aires = UTC-3): 20:30 y 21:10; un pedido a la 01:15 del día 2 (cuenta para el día 2).
    const a = await order(customers[0]!, [{ productId: p.pizza, quantity: 2 }], "2024-03-10T23:30:00Z");
    await testDb().query("UPDATE orders SET ready_at = confirmed_at + interval '20 minutes' WHERE id = $1", [a]);
    const b = await order(customers[1]!, [{ productId: p.pizza, quantity: 1 }, { productId: p.coca, quantity: 2 }], "2024-03-11T00:10:00Z", true);
    await testDb().query("UPDATE orders SET ready_at = confirmed_at + interval '30 minutes' WHERE id = $1", [b]);
    await order(customers[0]!, [{ productId: p.coca, quantity: 1 }], "2024-03-11T04:15:00Z");
    // Cancelado: no cuenta en ventas ni productos, sí en cancelados.
    const cancelled = await order(customers[2]!, [{ productId: p.pizza, quantity: 5 }], "2024-03-11T22:00:00Z");
    await transitionOrder(cancelled, parseTransitionInput({ to: "CANCELLED", version: (await findOrderDetail(cancelled))!.version, reason: "Prueba" }), attention);
    await testDb().query("UPDATE orders SET created_at = '2024-03-11T22:00:00Z' WHERE id = $1", [cancelled]);
    // Período anterior (9/3): un pedido.
    await order(customers[1]!, [{ productId: p.coca, quantity: 1 }], "2024-03-09T23:00:00Z");
  });

  afterAll(async () => {
    await closeTestDb();
    await getPool().end();
    getRedis().disconnect();
  });

  it("totales: ventas y pedidos sin cancelados, clientes únicos, tipos de entrega y preparación", async () => {
    expect(await reportTotals(RANGE)).toEqual({
      orders: 3,
      // 2 pizzas + (1 pizza + 2 cocas + envío) + 1 coca
      salesCents: 2_000_000 + (1_000_000 + 600_000 + 100_000) + 300_000,
      customers: 2,
      cancelled: 1,
      delivery: 1,
      pickup: 2,
      avgPrepMinutes: 25,
    });
    expect(await reportTotals({ from: "2024-03-09", to: "2024-03-09" })).toMatchObject({ orders: 1, salesCents: 300_000, avgPrepMinutes: null });
  });

  it("serie por día del negocio (la 01:15 cuenta para el día siguiente)", async () => {
    expect(await salesSeries(RANGE)).toEqual([
      { bucket: DAY1, salesCents: 2_000_000 + 1_700_000, orders: 2 },
      { bucket: DAY2, salesCents: 300_000, orders: 1 },
    ]);
  });

  it("ventas por categoría sin envíos y productos más vendidos por unidades", async () => {
    const categories = await salesByCategory(RANGE);
    expect(categories.map(({ name, salesCents, units }) => ({ name, salesCents, units }))).toEqual([
      { name: "Pizzas", salesCents: 3_000_000, units: 3 },
      { name: "Bebidas", salesCents: 900_000, units: 3 },
    ]);
    const top = await topProducts(RANGE, 5);
    // Empate en unidades: desempata por nombre ("Coca…" antes que "Pizza…").
    expect(top.map(({ productId, units, orders }) => ({ productId, units, orders }))).toEqual([
      { productId: p.coca, units: 3, orders: 2 },
      { productId: p.pizza, units: 3, orders: 2 },
    ]);
  });

  it("pedidos por hora en hora de Buenos Aires", async () => {
    const hours = await ordersByHour(RANGE);
    expect(hours.sort((x, y) => x.hour - y.hour)).toEqual([
      { hour: 1, orders: 1 },
      { hour: 20, orders: 1 },
      { hour: 21, orders: 1 },
    ]);
  });

  it("un período sin pedidos devuelve ceros y listas vacías", async () => {
    const empty = { from: "2024-02-01", to: "2024-02-02" };
    expect(await reportTotals(empty)).toEqual({ orders: 0, salesCents: 0, customers: 0, cancelled: 0, delivery: 0, pickup: 0, avgPrepMinutes: null });
    expect(await salesSeries(empty)).toEqual([]);
    expect(await salesByCategory(empty)).toEqual([]);
    expect(await topProducts(empty, 5)).toEqual([]);
    expect(await ordersByHour(empty)).toEqual([]);
  });
});
