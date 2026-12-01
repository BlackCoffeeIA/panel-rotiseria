import "server-only";
import { addDayRange } from "@/lib/db/day-range";
import { query, type Queryable } from "@/lib/db/pool";
import { granularity, type ReportRange, type SeriesPoint } from "@/lib/reports";

// Reportes. Todo sale de `orders` / `order_items` por fecha de alta del pedido (día del negocio).
// "Venta" = pedido no cancelado (incluye los que siguen en curso y el costo de envío): mismo criterio que
// "Pedidos hoy" e "Importe sin cancelados" del Historial.

export interface ReportTotals {
  orders: number;
  salesCents: number;
  customers: number;
  cancelled: number;
  delivery: number;
  pickup: number;
  /** Minutos promedio entre confirmado y listo; null si ningún pedido llegó a "Listo". */
  avgPrepMinutes: number | null;
}

export interface CategorySales {
  id: number;
  name: string;
  salesCents: number;
  units: number;
}

export interface TopProduct {
  productId: number;
  name: string;
  units: number;
  orders: number;
}

function rangeWhere(range: ReportRange, extra: string[] = []) {
  const values: unknown[] = [];
  const where: string[] = [];
  addDayRange("o.created_at", range, values, where);
  // $1 es la zona horaria (addDayRange la agrega primero): se reutiliza siempre como texto.
  return { values, sql: [...where, ...extra].join(" AND ") };
}

export async function reportTotals(range: ReportRange, db?: Queryable): Promise<ReportTotals> {
  const { values, sql } = rangeWhere(range);
  const result = await query<{ orders: string; sales: string; customers: string; cancelled: string; delivery: string; pickup: string; avg_prep: string | null }>(
    `SELECT count(*) FILTER (WHERE o.status <> 'CANCELLED') AS orders,
            coalesce(sum(o.total_cents) FILTER (WHERE o.status <> 'CANCELLED'), 0) AS sales,
            count(DISTINCT o.customer_id) FILTER (WHERE o.status <> 'CANCELLED') AS customers,
            count(*) FILTER (WHERE o.status = 'CANCELLED') AS cancelled,
            count(*) FILTER (WHERE o.status <> 'CANCELLED' AND o.delivery_type = 'DELIVERY') AS delivery,
            count(*) FILTER (WHERE o.status <> 'CANCELLED' AND o.delivery_type = 'PICKUP') AS pickup,
            round(avg(extract(epoch FROM o.ready_at - o.confirmed_at) / 60)
                  FILTER (WHERE o.status <> 'CANCELLED' AND o.ready_at IS NOT NULL AND o.confirmed_at IS NOT NULL)) AS avg_prep
       FROM orders o WHERE ${sql}`,
    values,
    db,
  );
  const row = result.rows[0]!;
  return {
    orders: Number(row.orders),
    salesCents: Number(row.sales),
    customers: Number(row.customers),
    cancelled: Number(row.cancelled),
    delivery: Number(row.delivery),
    pickup: Number(row.pickup),
    avgPrepMinutes: row.avg_prep === null ? null : Number(row.avg_prep),
  };
}

/** Ventas y pedidos por hora (un solo día), por día o por mes (rangos largos). Solo buckets con pedidos; `fillSeries` completa los ceros. */
export async function salesSeries(range: ReportRange, db?: Queryable): Promise<SeriesPoint[]> {
  const { values, sql } = rangeWhere(range, ["o.status <> 'CANCELLED'"]);
  // Formato elegido en el código (no viene del usuario).
  const format = { hour: "HH24", day: "YYYY-MM-DD", month: "YYYY-MM" }[granularity(range)];
  const result = await query<{ bucket: string; sales: string; orders: string }>(
    `SELECT to_char(o.created_at AT TIME ZONE $1, '${format}') AS bucket, sum(o.total_cents) AS sales, count(*) AS orders
       FROM orders o WHERE ${sql} GROUP BY 1 ORDER BY 1`,
    values,
    db,
  );
  return result.rows.map((row) => ({ bucket: row.bucket, salesCents: Number(row.sales), orders: Number(row.orders) }));
}

/** Ventas de productos por categoría actual del producto (sin envíos). Mayor primero. */
export async function salesByCategory(range: ReportRange, db?: Queryable): Promise<CategorySales[]> {
  const { values, sql } = rangeWhere(range, ["o.status <> 'CANCELLED'"]);
  const result = await query<{ id: string; name: string; sales: string; units: string }>(
    `SELECT c.id, c.name, sum(i.line_total_cents) AS sales, sum(i.quantity) AS units
       FROM order_items i
       JOIN orders o ON o.id = i.order_id
       JOIN products p ON p.id = i.product_id
       JOIN categories c ON c.id = p.category_id
      WHERE ${sql}
      GROUP BY c.id, c.name
      ORDER BY sales DESC, c.name`,
    values,
    db,
  );
  return result.rows.map((row) => ({ id: Number(row.id), name: row.name, salesCents: Number(row.sales), units: Number(row.units) }));
}

/** Productos más vendidos por unidades (todas las variantes juntas). Nombre: el más reciente del snapshot. */
export async function topProducts(range: ReportRange, limit: number, db?: Queryable): Promise<TopProduct[]> {
  const { values, sql } = rangeWhere(range, ["o.status <> 'CANCELLED'"]);
  values.push(limit);
  const result = await query<{ product_id: string; name: string; units: string; orders: string }>(
    `SELECT i.product_id, (array_agg(i.product_name ORDER BY o.created_at DESC, i.id DESC))[1] AS name,
            sum(i.quantity) AS units, count(DISTINCT o.id) AS orders
       FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE ${sql}
      GROUP BY i.product_id
      ORDER BY units DESC, name
      LIMIT $${values.length}`,
    values,
    db,
  );
  return result.rows.map((row) => ({ productId: Number(row.product_id), name: row.name, units: Number(row.units), orders: Number(row.orders) }));
}

/** Pedidos no cancelados por hora del día (hora de Buenos Aires). Solo horas con pedidos. */
export async function ordersByHour(range: ReportRange, db?: Queryable): Promise<{ hour: number; orders: number }[]> {
  const { values, sql } = rangeWhere(range, ["o.status <> 'CANCELLED'"]);
  const result = await query<{ hour: number; orders: string }>(
    `SELECT extract(hour FROM o.created_at AT TIME ZONE $1)::int AS hour, count(*) AS orders FROM orders o WHERE ${sql} GROUP BY 1`,
    values,
    db,
  );
  return result.rows.map((row) => ({ hour: row.hour, orders: Number(row.orders) }));
}
