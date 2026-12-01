import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatusBadge } from "@/components/orders/badges";
import { BarList, Card, KpiTile, SummaryRow } from "@/components/reports/ReportBlocks";
import { HourlyChart, SalesChart } from "@/components/reports/ReportCharts";
import { ReportFilters } from "@/components/reports/ReportFilters";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { requirePagePermission } from "@/lib/auth/session";
import { formatCents, formatDateTime, formatDuration } from "@/lib/format";
import { historyHref, parseHistoryFilters } from "@/lib/orders/history";
import {
  averageCents,
  bucketFullLabel,
  bucketLabel,
  dayLabel,
  fillSeries,
  granularity,
  hourlyWindow,
  parseReportRange,
  percentChange,
  previousRange,
  rangeDays,
  share,
} from "@/lib/reports";
import { listOrderHistory } from "@/lib/repositories/orders";
import { ordersByHour, reportTotals, salesByCategory, salesSeries, topProducts } from "@/lib/repositories/reports";

export const metadata: Metadata = { title: "Reportes" };

const TOP_PRODUCTS = 5;
const RECENT_ORDERS = 8;
const SERIES_TITLE = { hour: "Ventas por hora", day: "Ventas por día", month: "Ventas por mes" } as const;

function rangeText(range: { from: string; to: string }) {
  return range.from === range.to ? `el ${dayLabel(range.from)}` : `del ${dayLabel(range.from)} al ${dayLabel(range.to)}`;
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePagePermission("reports:read");
  const raw = await searchParams;
  const range = parseReportRange({ from: [raw.from].flat()[0], to: [raw.to].flat()[0] });
  const previous = previousRange(range);

  const [totals, before, series, categories, products, hours, recent] = await Promise.all([
    reportTotals(range),
    reportTotals(previous),
    salesSeries(range),
    salesByCategory(range),
    topProducts(range, TOP_PRODUCTS),
    ordersByHour(range),
    listOrderHistory({ ...range, status: null, deliveryType: null, q: "" }, { limit: RECENT_ORDERS, offset: 0 }),
  ]);

  const header = (
    <PageHeader
      icon="reports"
      title="Reportes"
      subtitle="Analizá tus ventas, pedidos y rendimiento del negocio"
      actions={
        <Button disabled title="Próximamente">
          Descargar reporte
          <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs text-brand">Próximamente</span>
        </Button>
      }
    />
  );
  const filters = <ReportFilters range={range} comparison={`los ${rangeDays(previous)} días anteriores (${rangeText(previous).replace(/^(el|del) /, "")})`} />;

  if (totals.orders === 0 && totals.cancelled === 0) {
    return (
      <>
        {header}
        {filters}
        <EmptyState icon="reports" title="Sin pedidos en este período" description={`No hay pedidos ${rangeText(range)}. Probá con otro período.`} />
      </>
    );
  }

  const ticket = averageCents(totals.salesCents, totals.orders);
  const ticketBefore = averageCents(before.salesCents, before.orders);
  const categoryTotal = categories.reduce((sum, c) => sum + c.salesCents, 0);
  const maxCategory = Math.max(...categories.map((c) => c.salesCents), 1);
  const unitsTotal = categories.reduce((sum, c) => sum + c.units, 0);
  const maxUnits = Math.max(...products.map((p) => p.units), 1);
  const hourly = hourlyWindow(hours);
  const allOrders = totals.orders + totals.cancelled;

  return (
    <>
      {header}
      {filters}

      <div className="mb-5 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <KpiTile icon="orders" tone="blue" label="Total de pedidos" value={String(totals.orders)} change={percentChange(totals.orders, before.orders)} />
        <KpiTile icon="cash" tone="teal" label="Ventas totales" value={formatCents(totals.salesCents)} change={percentChange(totals.salesCents, before.salesCents)} />
        <KpiTile
          icon="tag"
          tone="indigo"
          label="Ticket promedio"
          value={ticket === null ? "—" : formatCents(Math.round(ticket / 100) * 100)}
          change={ticket === null || ticketBefore === null ? null : percentChange(ticket, ticketBefore)}
        />
        <KpiTile icon="customers" tone="slate" label="Clientes únicos" value={String(totals.customers)} change={percentChange(totals.customers, before.customers)} />
      </div>

      <div className="mb-5 grid gap-4 xl:grid-cols-3">
        <Card icon="reports" title={SERIES_TITLE[granularity(range)]} subtitle="Pasá el mouse o usá las flechas para ver el detalle de cada punto." className="xl:col-span-2">
          <SalesChart
            bucketHead={granularity(range) === "hour" ? "Hora" : "Fecha"}
            points={fillSeries(range, series).map((p) => ({
              label: bucketLabel(p.bucket),
              fullLabel: bucketFullLabel(p.bucket),
              salesCents: p.salesCents,
              orders: p.orders,
            }))}
          />
        </Card>
        <Card icon="grid" title="Ventas por categoría" subtitle={`Productos, sin envíos: ${formatCents(categoryTotal)}`}>
          {categories.length === 0 ? (
            <p className="text-sm text-subtle">Sin productos vendidos.</p>
          ) : (
            <BarList
              rows={categories.map((c) => ({
                key: c.id,
                label: c.name,
                value: formatCents(c.salesCents),
                percent: share(c.salesCents, categoryTotal),
                barPercent: (c.salesCents / maxCategory) * 100,
              }))}
            />
          )}
        </Card>
      </div>

      <div className="mb-5 grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Card icon="star" title="Productos más vendidos" subtitle="Por unidades, todas las variantes juntas">
          {products.length === 0 ? (
            <p className="text-sm text-subtle">Sin productos vendidos.</p>
          ) : (
            <BarList
              ranked
              rows={products.map((p) => ({
                key: p.productId,
                label: p.name,
                detail: `${p.orders} ${p.orders === 1 ? "pedido" : "pedidos"}`,
                value: `${p.units} u.`,
                percent: share(p.units, unitsTotal),
                barPercent: (p.units / maxUnits) * 100,
              }))}
            />
          )}
        </Card>
        <Card icon="clock" title="Pedidos por hora" subtitle="Hora en que entró el pedido (0 a 23 h)">
          {hourly.length === 0 ? <p className="text-sm text-subtle">Sin pedidos.</p> : <HourlyChart hours={hourly} />}
        </Card>
        <Card icon="calendar" title="Resumen del período" className="lg:col-span-2 xl:col-span-1">
          <ul>
            <SummaryRow icon="scooter" iconClass="text-status-delivery" label="Pedidos con delivery" value={String(totals.delivery)} detail={`${share(totals.delivery, totals.orders)} %`} />
            <SummaryRow icon="store" iconClass="text-warning" label="Pedidos para retirar" value={String(totals.pickup)} detail={`${share(totals.pickup, totals.orders)} %`} />
            <SummaryRow
              icon="x-circle"
              iconClass="text-status-cancelled"
              label="Pedidos cancelados"
              value={String(totals.cancelled)}
              detail={`${share(totals.cancelled, allOrders)} %`}
            />
            <SummaryRow
              icon="flame"
              iconClass="text-status-preparing"
              label="Tiempo promedio de preparación"
              value={totals.avgPrepMinutes === null ? "—" : formatDuration(totals.avgPrepMinutes)}
            />
          </ul>
          <p className="mt-2 text-xs text-subtle">Preparación: de confirmado a listo. Cancelados sobre el total de pedidos, incluidos los cancelados.</p>
        </Card>
      </div>

      <Card icon="orders" title="Detalle de ventas" subtitle={`Últimos ${RECENT_ORDERS} pedidos del período`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-subtle">
                <th className="py-2 pr-4 font-medium">Fecha</th>
                <th className="py-2 pr-4 font-medium">Pedido</th>
                <th className="py-2 pr-4 font-medium">Cliente</th>
                <th className="py-2 pr-4 text-right font-medium">Total</th>
                <th className="py-2 pr-4 font-medium">Método de pago</th>
                <th className="py-2 font-medium">Estado</th>
              </tr>
            </thead>
            <tbody>
              {recent.items.map((order) => (
                <tr key={order.id} className="border-b border-border/60 last:border-0">
                  <td className="tabular whitespace-nowrap py-2 pr-4 text-muted">{formatDateTime(order.createdAt)}</td>
                  <td className="py-2 pr-4">
                    <Link href={`/pedidos?pedido=${order.id}`} className="tabular inline-flex min-h-11 items-center font-semibold text-report hover:underline">
                      #{order.number}
                    </Link>
                  </td>
                  <td className="py-2 pr-4">{order.customerName}</td>
                  <td className={`tabular whitespace-nowrap py-2 pr-4 text-right ${order.status === "CANCELLED" ? "text-subtle line-through" : ""}`}>{formatCents(order.totalCents)}</td>
                  <td className="py-2 pr-4 text-muted">{order.paymentMethodName}</td>
                  <td className="whitespace-nowrap py-2">
                    <StatusBadge status={order.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Link href={historyHref(parseHistoryFilters({ from: range.from, to: range.to }))} className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-report hover:underline">
          Ver los {recent.total} pedidos en el Historial
        </Link>
      </Card>
    </>
  );
}
