"use client";

import { useEffect, useState } from "react";
import { Clock } from "@/components/layout/Clock";
import { PageHeader } from "@/components/layout/PageHeader";
import { DeliveryBadge, PaymentBadge, StatusBadge, WhatsAppSourceBadge } from "@/components/orders/badges";
import { OrderDetailPanel } from "@/components/orders/OrderDetailPanel";
import { OrderForm } from "@/components/orders/OrderForm";
import { ACTION_STYLE, STATUS_STYLE } from "@/components/orders/order-style";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon, type IconName } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/overlays";
import { apiFetch } from "@/lib/client/api";
import { useLinkedSelection } from "@/lib/client/use-linked-selection";
import { usePolling } from "@/lib/client/use-polling";
import { formatCents, formatDuration, formatTime } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { NEXT_ACTION_LABELS, nextStatus, STATUS_LABELS, type OrderStatus } from "@/lib/orders/status";
import type { OrderListItem, OrderSummary } from "@/lib/repositories/orders";

export interface OrdersPermissions {
  canWrite: boolean;
  canPay: boolean;
  canCancelLate: boolean;
}

type StatusFilter = OrderStatus | "ACTIVE" | "";

interface Filters {
  status: StatusFilter;
  deliveryType: "" | "DELIVERY" | "PICKUP";
  paymentStatus: "" | "PAID" | "UNPAID";
  q: string;
}

const EMPTY_FILTERS: Filters = { status: "", deliveryType: "", paymentStatus: "", q: "" };

function KpiButton({
  icon,
  label,
  value,
  hint,
  className,
  active,
  onClick,
}: {
  icon: IconName;
  label: string;
  value: string | number;
  hint?: string;
  className: string;
  active?: boolean;
  onClick?: () => void;
}) {
  // Los contadores de color llevan el ícono sobre un cuadro translúcido; los neutros, sobre la superficie.
  // Formato compacto hasta 1680 px (105rem): sin ícono grande. El ícono chico va al lado del título desde tablet (sm),
  // salvo entre 1280 px (80rem, los 7 en una fila) y 1360 px (xl), donde no entra; en el celular tampoco entra.
  const filled = Boolean(onClick);
  const content = (
    <>
      <span
        className={`hidden size-12 shrink-0 place-items-center rounded-control min-[105rem]:grid ${filled ? "bg-black/20 ring-1 ring-white/30" : "border border-border bg-surface-2"}`}
      >
        <Icon name={icon} size={24} strokeWidth={2.25} />
      </span>
      <span className="min-w-0 text-left">
        <span className="flex items-center gap-1.5 text-[13px] font-semibold min-[105rem]:text-sm">
          <Icon name={icon} size={16} strokeWidth={2.25} className="hidden shrink-0 sm:block min-[80rem]:hidden xl:block min-[105rem]:hidden" />
          <span className="truncate">{label}</span>
        </span>
        <span className="tabular block text-2xl font-bold leading-tight">{value}</span>
        {/* Siempre ocupa su renglón: así los números de todas las tarjetas quedan a la misma altura. */}
        <span className={`block truncate text-xs font-medium ${filled ? "" : "text-muted"}`}>{hint ?? "\u00a0"}</span>
      </span>
    </>
  );
  const base = `flex min-h-[5.5rem] items-center gap-3 rounded-card p-3 shadow-sm min-[105rem]:p-4 ${className}`;
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`${base} transition-transform hover:-translate-y-0.5 ${active ? "ring-[3px] ring-fg ring-offset-2 ring-offset-bg" : ""}`}
    >
      {content}
    </button>
  ) : (
    <div className={base}>{content}</div>
  );
}

function Chip({ label, count, active, onClick, icon }: { label: string; count?: number; active: boolean; onClick: () => void; icon?: IconName }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex h-11 items-center gap-2 rounded-control border px-3 text-sm font-medium transition-colors ${
        active ? "border-brand bg-brand-soft text-fg" : "border-border bg-surface text-muted shadow-sm hover:bg-surface-2 hover:text-fg"
      }`}
    >
      {icon && <Icon name={icon} size={16} />}
      {label}
      {count !== undefined && <span className="tabular rounded-md bg-surface-3 px-1.5 text-xs text-fg">{count}</span>}
    </button>
  );
}

function OrderCard({
  order,
  permissions,
  busy,
  onOpen,
  onAdvance,
}: {
  order: OrderListItem;
  permissions: OrdersPermissions;
  busy: boolean;
  onOpen: () => void;
  onAdvance: (to: OrderStatus) => void;
}) {
  const next = nextStatus(order);
  // Confirmar requiere orders:write; las transiciones de cocina están permitidas a ADMIN/ATTENTION.
  const canAdvance = next !== null && (next !== "CONFIRMED" || permissions.canWrite);
  const action = next ? ACTION_STYLE[next] : undefined;
  const visibleItems = order.items.slice(0, 3);
  return (
    <article className="relative flex flex-col overflow-hidden rounded-card border border-border bg-surface pl-1.5 shadow-sm">
      {/* Franja del color del estado: se ve de un vistazo sin pintar toda la tarjeta. */}
      <span className={`absolute inset-y-0 left-0 w-1.5 ${STATUS_STYLE[order.status].stripe}`} aria-hidden="true" />
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 pb-2 pt-4">
        <span className="tabular text-xl font-bold">#{order.number}</span>
        <span className="tabular text-sm text-muted">{formatTime(order.createdAt)}</span>
        {order.source === "WHATSAPP" && <WhatsAppSourceBadge />}
        <span className="ml-auto">
          <StatusBadge status={order.status} />
        </span>
      </header>
      <div className="flex flex-1 flex-col gap-2 px-4 pb-3 text-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2 font-semibold">
            <Icon name="user" size={16} className="shrink-0 text-muted" />
            <span className="truncate">{order.customerName}</span>
          </span>
          <DeliveryBadge type={order.deliveryType} />
        </div>
        <span className="tabular flex items-center gap-2 text-muted">
          <Icon name="phone" size={16} /> {formatPhone(order.customerPhone)}
        </span>
        {order.deliveryAddress && (
          <span className="flex items-center gap-2 text-muted">
            <Icon name="map-pin" size={16} className="shrink-0" /> <span className="truncate">{order.deliveryAddress}</span>
          </span>
        )}
        <ul className="mt-1 rounded-control border border-border/70 bg-surface-2 px-3 py-2">
          {visibleItems.map((item, index) => (
            <li key={index} className="truncate">
              <span className="tabular font-semibold">{item.quantity} ×</span> {item.productName}
              {item.variantName && <span className="text-muted"> · {item.variantName}</span>}
            </li>
          ))}
          {order.items.length > visibleItems.length && <li className="text-xs text-muted">y {order.items.length - visibleItems.length} más…</li>}
        </ul>
        <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
            <Icon name="card" size={15} /> {order.paymentMethodName}
          </span>
          <PaymentBadge status={order.paymentStatus} paidCents={order.paidCents} totalCents={order.totalCents} />
          <span className="tabular ml-auto text-lg font-bold">{formatCents(order.totalCents)}</span>
        </div>
      </div>
      {/* En el celular los botones van uno debajo del otro: de a dos no entraban los textos. */}
      <footer className="grid gap-2 px-4 pb-4 sm:grid-cols-2">
        {canAdvance && next && action ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAdvance(next)}
            className={`inline-flex h-11 items-center justify-center gap-1.5 rounded-control px-2 text-sm font-semibold disabled:opacity-60 ${action.className}`}
          >
            <Icon name={action.icon} size={16} />
            <span className="truncate">{busy ? "Guardando…" : NEXT_ACTION_LABELS[next]}</span>
          </button>
        ) : (
          <span className="hidden sm:block" />
        )}
        <Button icon="eye" onClick={onOpen}>
          Ver detalle
        </Button>
      </footer>
    </article>
  );
}

function buildQuery(filters: Filters): string {
  const params = new URLSearchParams();
  if (filters.status) params.set("status", filters.status);
  if (filters.deliveryType) params.set("deliveryType", filters.deliveryType);
  if (filters.paymentStatus) params.set("paymentStatus", filters.paymentStatus);
  if (filters.q.trim()) params.set("q", filters.q.trim());
  return params.size ? `?${params}` : "";
}

/**
 * Pantalla de pedidos: alcance "hoy + activos" (el resto está en Historial).
 * Polling ~2 s del listado y de los KPIs con ETag.
 */
export function OrdersView({
  permissions,
  paymentMethods,
  initialSelectedId,
}: {
  permissions: OrdersPermissions;
  paymentMethods: { code: string; name: string }[];
  initialSelectedId: number | null;
}) {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useLinkedSelection(initialSelectedId);
  const [form, setForm] = useState<{ orderId: number | null } | null>(null);
  const [busy, setBusy] = useState<Set<number>>(new Set());
  const { toastNode, showToast } = useToast();

  // La búsqueda se aplica 300 ms después de dejar de escribir.
  useEffect(() => {
    const timer = setTimeout(() => setFilters((f) => (f.q === search ? f : { ...f, q: search })), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const list = usePolling<{ items: OrderListItem[] }>(`/api/orders${buildQuery(filters)}`);
  const summary = usePolling<OrderSummary>("/api/orders/summary");
  const items = list.data?.items ?? [];
  const selected = items.find((order) => order.id === selectedId);
  const s = summary.data;

  async function advance(order: OrderListItem, to: OrderStatus) {
    setBusy((current) => new Set(current).add(order.id));
    const result = await apiFetch(`/api/orders/${order.id}/transitions`, { method: "POST", body: { to, version: order.version, origin: "PANEL" } });
    if (result.ok) showToast(`Pedido #${order.number}: ${STATUS_LABELS[to]}.`);
    else showToast(result.status === 409 ? `Otra persona actualizó el pedido #${order.number}. Se refrescó.` : result.error.message, "error");
    await Promise.all([list.refresh(), summary.refresh()]);
    setBusy((current) => {
      const copy = new Set(current);
      copy.delete(order.id);
      return copy;
    });
  }

  const toggle = <K extends keyof Filters>(key: K, value: Filters[K]) => setFilters((f) => ({ ...f, [key]: f[key] === value ? "" : value }));
  const hasFilters = filters.status || filters.deliveryType || filters.paymentStatus || filters.q;

  return (
    <>
      <PageHeader
        icon="orders"
        title="Panel de pedidos"
        subtitle="Gestioná todos los pedidos del local en tiempo real"
        actions={
          <>
            <Clock />
            {permissions.canWrite && (
              <Button variant="primary" size="lg" icon="plus" onClick={() => setForm({ orderId: null })} className="shadow-lg shadow-brand/25">
                Nuevo pedido
              </Button>
            )}
          </>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4 min-[80rem]:grid-cols-7">
        <KpiButton icon="orders" label="Pedidos hoy" value={s?.todayCount ?? "—"} hint="sin cancelados" className="border border-border bg-surface" />
        <KpiButton icon="clock" label="Nuevos" value={s?.byStatus.NEW ?? "—"} hint="por confirmar" className="bg-brand text-white" active={filters.status === "NEW"} onClick={() => toggle("status", "NEW")} />
        <KpiButton icon="orders" label="Confirmados" value={s?.byStatus.CONFIRMED ?? "—"} hint="esperan cocina" className="bg-fill-new text-white" active={filters.status === "CONFIRMED"} onClick={() => toggle("status", "CONFIRMED")} />
        <KpiButton icon="flame" label="En preparación" value={s?.byStatus.PREPARING ?? "—"} hint="en cocina" className="bg-fill-preparing text-white" active={filters.status === "PREPARING"} onClick={() => toggle("status", "PREPARING")} />
        <KpiButton icon="check-circle" label="Listos" value={s?.byStatus.READY ?? "—"} hint="para entregar" className="bg-fill-ready text-white" active={filters.status === "READY"} onClick={() => toggle("status", "READY")} />
        <KpiButton icon="scooter" label="En delivery" value={s?.byStatus.OUT_FOR_DELIVERY ?? "—"} hint="en camino" className="bg-fill-delivery text-white" active={filters.status === "OUT_FOR_DELIVERY"} onClick={() => toggle("status", "OUT_FOR_DELIVERY")} />
        <KpiButton
          icon="reports"
          label="Tiempo promedio"
          value={s?.avgPrepMinutesToday != null ? formatDuration(s.avgPrepMinutesToday) : "—"}
          hint={s?.avgPrepMinutesToday != null ? "confirmado → listo, hoy" : "sin datos hoy"}
          className="border border-border bg-surface"
        />
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="relative min-w-60 flex-1 basis-full sm:basis-auto">
          <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Número, cliente, teléfono o producto…"
            aria-label="Buscar pedidos"
            className="h-11 w-full rounded-control border border-border bg-surface pl-10 pr-3 text-sm shadow-sm placeholder:text-subtle focus:border-brand focus:outline-none"
          />
        </div>
        {/* En el celular los filtros van en una sola fila que se desliza con el dedo; desde tablet vuelven a acomodarse
            en renglones junto al buscador. */}
        <div className="-mx-4 flex w-[calc(100%+2rem)] gap-2 overflow-x-auto px-4 pb-1 [&>*]:shrink-0 sm:contents">
          <Chip label="Todos" active={!hasFilters} onClick={() => { setFilters(EMPTY_FILTERS); setSearch(""); }} />
          <Chip label="Activos" active={filters.status === "ACTIVE"} onClick={() => toggle("status", "ACTIVE")} />
          <Chip icon="scooter" label="Delivery" count={s?.byDeliveryType.DELIVERY} active={filters.deliveryType === "DELIVERY"} onClick={() => toggle("deliveryType", "DELIVERY")} />
          <Chip icon="store" label="Retiro" count={s?.byDeliveryType.PICKUP} active={filters.deliveryType === "PICKUP"} onClick={() => toggle("deliveryType", "PICKUP")} />
          <Chip icon="cash" label="Sin cobrar" count={s?.unpaidCount} active={filters.paymentStatus === "UNPAID"} onClick={() => toggle("paymentStatus", "UNPAID")} />
          <Chip label="Pagados" count={s?.paidCount} active={filters.paymentStatus === "PAID"} onClick={() => toggle("paymentStatus", "PAID")} />
          <div className="relative">
            <select
              aria-label="Filtrar por estado"
              value={filters.status === "ACTIVE" ? "" : filters.status}
              onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value as StatusFilter }))}
              className="h-11 min-w-48 appearance-none rounded-control border border-border bg-surface pl-3 pr-10 text-sm text-fg shadow-sm focus:border-brand focus:outline-none"
            >
              <option value="">Todos los estados</option>
              {(Object.keys(STATUS_LABELS) as OrderStatus[]).map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABELS[status]}
                </option>
              ))}
            </select>
            <Icon name="chevron-down" size={18} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted" />
          </div>
        </div>
      </div>

      {(list.offline || list.error) && (
        <div role="alert" className="mb-4 flex items-center gap-3 rounded-control border border-danger/40 bg-danger/10 px-4 py-3 text-sm">
          <Icon name="wifi-off" size={20} className="shrink-0 text-danger" />
          {list.offline ? "Sin conexión con el servidor. Reintentando…" : list.error}
        </div>
      )}

      {!list.data && !list.offline && !list.error ? (
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3 min-[112.5rem]:grid-cols-4" aria-busy="true">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-72 animate-pulse rounded-card bg-surface" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon="orders"
          title={hasFilters ? "Sin resultados" : "Todavía no hay pedidos hoy"}
          description={hasFilters ? "Ningún pedido coincide con los filtros." : "Cargá un pedido con “Nuevo pedido”. Acá aparecen los de hoy y los que siguen activos."}
        />
      ) : (
        // Una tarjeta por fila en la tablet parada: de a dos quedaban angostas y se cortaban.
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3 min-[112.5rem]:grid-cols-4">
          {items.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              permissions={permissions}
              busy={busy.has(order.id)}
              onOpen={() => setSelectedId(order.id)}
              onAdvance={(to) => void advance(order, to)}
            />
          ))}
        </div>
      )}

      {selectedId !== null && (
        <OrderDetailPanel
          key={selectedId}
          orderId={selectedId}
          changeKey={selected ? `${selected.version}|${selected.updatedAt}` : ""}
          permissions={permissions}
          paymentMethods={paymentMethods}
          onClose={() => setSelectedId(null)}
          onEdit={() => setForm({ orderId: selectedId })}
          onChanged={async (message) => {
            showToast(message);
            await Promise.all([list.refresh(), summary.refresh()]);
          }}
          onError={(message) => showToast(message, "error")}
        />
      )}

      {form && (
        <OrderForm
          orderId={form.orderId}
          onClose={() => setForm(null)}
          onSaved={async (id, message) => {
            setForm(null);
            showToast(message);
            await Promise.all([list.refresh(), summary.refresh()]);
            setSelectedId(id);
          }}
        />
      )}
      {toastNode}
    </>
  );
}
