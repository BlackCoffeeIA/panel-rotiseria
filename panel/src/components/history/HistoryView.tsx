"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { DeliveryBadge, PaymentBadge, StatusBadge, WhatsAppSourceBadge } from "@/components/orders/badges";
import { OrderDetailPanel } from "@/components/orders/OrderDetailPanel";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { inputClass } from "@/components/ui/forms";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/overlays";
import { formatCents, formatDateTime } from "@/lib/format";
import {
  actorParam,
  HISTORY_STATUS_FILTERS,
  HISTORY_STATUS_LABELS,
  historyHref,
  quickRange,
  type HistoryActorFilter,
  type HistoryChangeFilter,
  type HistoryFilters,
} from "@/lib/orders/history";
import { DELIVERY_TYPE_LABELS, historyActorLabel, ORDER_STATUSES, ORIGIN_LABELS, STATUS_LABELS, type DeliveryType } from "@/lib/orders/status";
import type { OrderHistoryPage, StatusChangeEntry } from "@/lib/repositories/orders";

const QUICK_RANGES = [
  { kind: "today", label: "Hoy" },
  { kind: "yesterday", label: "Ayer" },
  { kind: "7d", label: "7 días" },
  { kind: "30d", label: "30 días" },
] as const;

const CHANGE_OPTIONS: { value: HistoryChangeFilter; label: string }[] = [
  { value: "CREATED", label: "Pedido creado" },
  ...ORDER_STATUSES.filter((status) => status !== "NEW").map((status) => ({ value: status, label: STATUS_LABELS[status] })),
];

const labelClass = "mb-1.5 block text-xs font-medium uppercase tracking-wide text-subtle";

function itemsSummary(items: { quantity: number; productName: string; variantName: string | null }[]): string {
  return items.map((item) => `${item.quantity} × ${item.productName}${item.variantName ? ` (${item.variantName})` : ""}`).join(", ");
}

function Pagination({ page, total, pageSize, noun, onPage }: { page: number; total: number; pageSize: number; noun: string; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm text-muted">
      <span>
        Mostrando {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} de {total} {noun}
      </span>
      {pages > 1 && (
        <div className="flex gap-2">
          <Button disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Página anterior">
            ‹
          </Button>
          <span className="grid h-11 place-items-center px-2">
            {page} / {pages}
          </span>
          <Button disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Página siguiente">
            ›
          </Button>
        </div>
      )}
    </footer>
  );
}

/**
 * Historial: pedidos de cualquier fecha y auditoría de cambios de estado. Solo consulta:
 * los filtros viven en la URL y la página se arma en el servidor; el detalle no permite avanzar, editar ni cancelar.
 */
export function HistoryView({
  filters,
  orders,
  changes,
  pageSize,
  users,
  paymentMethods,
  canPay,
}: {
  filters: HistoryFilters;
  orders: OrderHistoryPage | null;
  changes: { items: StatusChangeEntry[]; total: number } | null;
  pageSize: number;
  users: { id: number; name: string; isActive: boolean }[];
  paymentMethods: { code: string; name: string }[];
  canPay: boolean;
}) {
  const router = useRouter();
  const { toastNode, showToast } = useToast();
  const [search, setSearch] = useState(filters.q);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const go = (changesToApply: Partial<HistoryFilters>) => router.push(historyHref({ ...filters, page: 1, ...changesToApply }));

  function onSearch(event: FormEvent) {
    event.preventDefault();
    go({ q: search.trim().slice(0, 80) });
  }

  const activeQuick = QUICK_RANGES.find(({ kind }) => {
    const range = quickRange(kind);
    return range.from === filters.from && range.to === filters.to;
  })?.kind;
  const isChanges = filters.view === "changes";
  const hasFilters = Boolean(filters.q || (isChanges ? filters.change || filters.actor : filters.status || filters.deliveryType));

  return (
    <>
      <nav aria-label="Vista del historial" className="mb-5 inline-flex rounded-control border border-border bg-surface p-1">
        {(
          [
            { view: "orders", label: "Pedidos", icon: "orders" },
            { view: "changes", label: "Cambios de estado", icon: "history" },
          ] as const
        ).map((tab) => (
          <Link
            key={tab.view}
            href={historyHref({ ...filters, view: tab.view, page: 1 })}
            aria-current={filters.view === tab.view ? "page" : undefined}
            className={`inline-flex h-11 items-center gap-2 rounded-control px-4 text-sm font-semibold ${
              filters.view === tab.view ? "bg-brand text-white" : "text-muted hover:bg-surface-2 hover:text-fg"
            }`}
          >
            <Icon name={tab.icon} size={18} />
            {tab.label}
          </Link>
        ))}
      </nav>

      <section className="mb-5 space-y-4 rounded-card border border-border bg-surface p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <span className={labelClass}>Período</span>
            <div className="flex flex-wrap gap-2">
              {QUICK_RANGES.map(({ kind, label }) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={activeQuick === kind}
                  onClick={() => go(quickRange(kind))}
                  className={`h-11 rounded-control border px-3 text-sm font-semibold ${
                    activeQuick === kind ? "border-brand bg-brand-soft text-brand" : "border-border bg-surface-2 text-muted hover:text-fg"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {/* Desde y Hasta van juntos; en el celular, lado a lado a lo ancho. */}
          <div className="flex w-full gap-3 sm:w-auto">
            <label className="min-w-0 flex-1 sm:flex-none">
              <span className={labelClass}>Desde</span>
              <input type="date" value={filters.from} required onChange={(e) => e.target.value && go({ from: e.target.value })} className={`${inputClass} sm:w-44`} />
            </label>
            <label className="min-w-0 flex-1 sm:flex-none">
              <span className={labelClass}>Hasta</span>
              <input type="date" value={filters.to} required onChange={(e) => e.target.value && go({ to: e.target.value })} className={`${inputClass} sm:w-44`} />
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          {isChanges ? (
            <>
              <label className="min-w-0 flex-1 sm:min-w-48 sm:flex-none">
                <span className={labelClass}>Cambio</span>
                <select value={filters.change ?? ""} onChange={(e) => go({ change: (e.target.value || null) as HistoryChangeFilter | null })} className={inputClass}>
                  <option value="">Todos</option>
                  {CHANGE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0 flex-1 sm:min-w-48 sm:flex-none">
                <span className={labelClass}>Quién</span>
                <select
                  value={actorParam(filters.actor)}
                  onChange={(e) => {
                    const value = e.target.value;
                    const actor: HistoryActorFilter | null =
                      value === "BOT" || value === "SYSTEM" ? { kind: value } : value ? { kind: "USER", userId: Number(value) } : null;
                    go({ actor });
                  }}
                  className={inputClass}
                >
                  <option value="">Todos</option>
                  {users.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.name}
                      {user.isActive ? "" : " (desactivado)"}
                    </option>
                  ))}
                  <option value="BOT">Bot de WhatsApp</option>
                  <option value="SYSTEM">Sistema</option>
                </select>
              </label>
            </>
          ) : (
            <>
              <label className="min-w-0 flex-1 sm:min-w-56 sm:flex-none">
                <span className={labelClass}>Resultado</span>
                <select value={filters.status ?? ""} onChange={(e) => go({ status: (e.target.value || null) as HistoryFilters["status"] })} className={inputClass}>
                  <option value="">Todos</option>
                  {HISTORY_STATUS_FILTERS.map((status) => (
                    <option key={status} value={status}>
                      {HISTORY_STATUS_LABELS[status]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0 flex-1 sm:min-w-40 sm:flex-none">
                <span className={labelClass}>Entrega</span>
                <select value={filters.deliveryType ?? ""} onChange={(e) => go({ deliveryType: (e.target.value || null) as DeliveryType | null })} className={inputClass}>
                  <option value="">Todas</option>
                  {(["DELIVERY", "PICKUP"] as const).map((type) => (
                    <option key={type} value={type}>
                      {DELIVERY_TYPE_LABELS[type]}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <form onSubmit={onSearch} role="search" className="flex flex-1 basis-full items-end gap-2 sm:min-w-64 sm:basis-auto">
            <label className="flex-1">
              <span className={labelClass}>Buscar</span>
              <span className="relative block">
                <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  type="search"
                  value={search}
                  maxLength={80}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cliente, teléfono, pedido o producto…"
                  className={`${inputClass} pl-10`}
                />
              </span>
            </label>
            <Button type="submit" variant="primary" icon="search">
              Buscar
            </Button>
          </form>
          {hasFilters && (
            <Link
              href={historyHref({ view: filters.view, from: filters.from, to: filters.to, status: null, deliveryType: null, change: null, actor: null, q: "", page: 1 })}
              onClick={() => setSearch("")}
              className="inline-flex h-11 items-center rounded-control px-2 text-sm font-semibold text-brand hover:underline"
            >
              Quitar filtros
            </Link>
          )}
        </div>
      </section>

      {orders &&
        (orders.total === 0 ? (
          <EmptyState icon="history" title="Sin pedidos" description="No hay pedidos con estos filtros en el período elegido. Probá con otras fechas." />
        ) : (
          <section className="overflow-hidden rounded-card border border-border bg-surface">
            <p className="flex flex-wrap gap-x-4 gap-y-1 border-b border-border px-4 py-3 text-sm">
              <span>
                <strong className="tabular">{orders.total}</strong> {orders.total === 1 ? "pedido" : "pedidos"}
              </span>
              <span className="text-muted">
                Importe sin cancelados: <strong className="tabular text-fg">{formatCents(orders.amountCents)}</strong>
              </span>
              {orders.cancelledCount > 0 && (
                <span className="text-muted">
                  Cancelados: <strong className="tabular text-fg">{orders.cancelledCount}</strong>
                </span>
              )}
            </p>
            {/* En tablets se esconden Productos y Entrega (están en el detalle) y, en la tablet parada, la fecha pasa
                debajo del número; en el celular también el cliente va debajo del número y el pago debajo del estado.
                Así Estado, Pago y Total se ven sin deslizar de costado. */}
            <div className="overflow-x-auto">
              <table className="w-full text-sm sm:min-w-[640px] min-[80rem]:min-w-[980px] [&_td]:px-2 [&_th]:px-2 sm:[&_td]:px-4 sm:[&_th]:px-4">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-subtle">
                    <th className="px-4 py-3 font-medium">Pedido</th>
                    <th className="hidden px-4 py-3 font-medium lg:table-cell">Fecha</th>
                    <th className="hidden px-4 py-3 font-medium sm:table-cell">Cliente</th>
                    <th className="hidden px-4 py-3 font-medium min-[80rem]:table-cell">Productos</th>
                    <th className="hidden px-4 py-3 font-medium min-[80rem]:table-cell">Entrega</th>
                    <th className="px-4 py-3 font-medium">Estado</th>
                    <th className="hidden px-4 py-3 font-medium sm:table-cell">Pago</th>
                    <th className="px-4 py-3 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.items.map((order) => (
                    <tr
                      key={order.id}
                      onClick={() => setSelectedId(order.id)}
                      className={`cursor-pointer border-b border-border/60 last:border-0 hover:bg-surface-2 ${selectedId === order.id ? "bg-surface-2" : ""}`}
                    >
                      <td className="px-4 py-3">
                        <button type="button" className="tabular inline-flex min-h-11 items-center gap-2 font-semibold" onClick={() => setSelectedId(order.id)}>
                          #{order.number}
                          {order.source === "WHATSAPP" && <WhatsAppSourceBadge compact />}
                        </button>
                        <span className="block truncate text-sm font-medium sm:hidden">{order.customerName}</span>
                        <span className="tabular block whitespace-nowrap text-xs text-muted lg:hidden">{formatDateTime(order.createdAt)}</span>
                      </td>
                      <td className="tabular hidden whitespace-nowrap px-4 py-3 text-muted lg:table-cell">{formatDateTime(order.createdAt)}</td>
                      <td className="hidden min-w-36 px-4 py-3 font-medium sm:table-cell">{order.customerName}</td>
                      <td className="hidden max-w-52 truncate px-4 py-3 text-muted min-[80rem]:table-cell" title={itemsSummary(order.items)}>
                        {itemsSummary(order.items)}
                      </td>
                      <td className="hidden whitespace-nowrap px-4 py-3 min-[80rem]:table-cell">
                        <DeliveryBadge type={order.deliveryType} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <StatusBadge status={order.status} />
                        <span className="mt-1 block sm:hidden">
                          <PaymentBadge status={order.paymentStatus} paidCents={order.paidCents} totalCents={order.totalCents} />
                        </span>
                      </td>
                      <td className="hidden whitespace-nowrap px-4 py-3 sm:table-cell">
                        <PaymentBadge status={order.paymentStatus} paidCents={order.paidCents} totalCents={order.totalCents} />
                      </td>
                      <td className={`tabular whitespace-nowrap px-4 py-3 text-right font-medium ${order.status === "CANCELLED" ? "text-subtle line-through" : ""}`}>{formatCents(order.totalCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={filters.page} total={orders.total} pageSize={pageSize} noun="pedidos" onPage={(page) => go({ page })} />
          </section>
        ))}

      {changes &&
        (changes.total === 0 ? (
          <EmptyState icon="history" title="Sin cambios" description="No hay cambios de estado con estos filtros en el período elegido." />
        ) : (
          <section className="overflow-hidden rounded-card border border-border bg-surface">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-subtle">
                    <th className="px-4 py-3 font-medium">Fecha y hora</th>
                    <th className="px-4 py-3 font-medium">Pedido</th>
                    <th className="px-4 py-3 font-medium">Cliente</th>
                    <th className="px-4 py-3 font-medium">Cambio</th>
                    <th className="px-4 py-3 font-medium">Quién</th>
                    <th className="px-4 py-3 font-medium">Desde</th>
                    <th className="px-4 py-3 font-medium">Motivo</th>
                  </tr>
                </thead>
                <tbody>
                  {changes.items.map((entry) => (
                    <tr key={entry.id} className="border-b border-border/60 last:border-0">
                      <td className="tabular whitespace-nowrap px-4 py-3 text-muted">{formatDateTime(entry.createdAt)}</td>
                      <td className="px-4 py-3">
                        <button type="button" className="tabular inline-flex min-h-11 items-center font-semibold text-brand hover:underline" onClick={() => setSelectedId(entry.orderId)}>
                          #{entry.orderNumber}
                        </button>
                      </td>
                      <td className="px-4 py-3">{entry.customerName}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {entry.fromStatus === null ? (
                          <span className="inline-flex items-center gap-2">
                            <span className="font-medium">Pedido creado</span>
                            <StatusBadge status={entry.toStatus} />
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5">
                            <StatusBadge status={entry.fromStatus} />
                            <Icon name="arrow-right" size={16} className="text-subtle" />
                            <StatusBadge status={entry.toStatus} />
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-medium">{historyActorLabel(entry)}</td>
                      <td className="px-4 py-3 text-muted">{ORIGIN_LABELS[entry.origin]}</td>
                      <td className="max-w-56 truncate px-4 py-3 text-muted" title={entry.reason ?? undefined}>
                        {entry.reason ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={filters.page} total={changes.total} pageSize={pageSize} noun="cambios" onPage={(page) => go({ page })} />
          </section>
        ))}

      {selectedId !== null && (
        <OrderDetailPanel
          key={selectedId}
          orderId={selectedId}
          changeKey=""
          readOnly
          permissions={{ canWrite: false, canPay, canCancelLate: false }}
          paymentMethods={paymentMethods}
          onClose={() => setSelectedId(null)}
          onEdit={() => undefined}
          onChanged={(message) => {
            showToast(message);
            router.refresh();
          }}
          onError={(message) => showToast(message, "error")}
        />
      )}
      {toastNode}
    </>
  );
}
