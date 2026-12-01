"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { KitchenOrderPanel } from "@/components/kitchen/KitchenOrderPanel";
import { DeliveryBadge } from "@/components/orders/badges";
import { ACTION_STYLE } from "@/components/orders/order-style";
import { Icon, type IconName } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/overlays";
import { apiFetch } from "@/lib/client/api";
import { minutesSince, useNow, usePolling } from "@/lib/client/use-polling";
import { formatDuration, formatTime } from "@/lib/format";
import { NEXT_ACTION_LABELS, nextStatus, type OrderStatus } from "@/lib/orders/status";
import type { KitchenOrder } from "@/lib/repositories/orders";

/** Columnas del Kanban y su estado de pedido. */
const COLUMNS: { status: OrderStatus; title: string; subtitle: string; icon: IconName; header: string; body: string; border: string }[] = [
  { status: "CONFIRMED", title: "Nuevos", subtitle: "Pedidos por procesar", icon: "orders", header: "bg-fill-new", body: "bg-status-new/10", border: "border-status-new" },
  { status: "PREPARING", title: "En preparación", subtitle: "En cocina ahora", icon: "flame", header: "bg-fill-preparing", body: "bg-status-preparing/10", border: "border-status-preparing" },
  { status: "READY", title: "Listos", subtitle: "Listos para entregar", icon: "check-circle", header: "bg-fill-ready", body: "bg-status-ready/10", border: "border-status-ready" },
  { status: "OUT_FOR_DELIVERY", title: "En delivery", subtitle: "En camino al cliente", icon: "scooter", header: "bg-fill-delivery", body: "bg-status-delivery/10", border: "border-status-delivery" },
];

interface BoardData {
  items: KitchenOrder[];
  prepTimeMinutes: number;
}

interface DragState {
  id: number;
  pointerId: number;
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
  width: number;
  x: number;
  y: number;
  active: boolean;
  over: OrderStatus | null;
}

/** Cronómetro (minutos en el estado actual) y texto según la columna. */
function timerFor(order: KitchenOrder, now: number, prepTimeMinutes: number) {
  switch (order.status) {
    case "CONFIRMED":
      return { minutes: minutesSince(order.confirmedAt ?? order.statusChangedAt, now), detail: null, late: false, progress: null };
    case "PREPARING": {
      const minutes = minutesSince(order.preparingAt ?? order.statusChangedAt, now);
      return { minutes, detail: null, late: minutes > prepTimeMinutes, progress: Math.min(1, minutes / Math.max(1, prepTimeMinutes)) };
    }
    case "READY": {
      const minutes = minutesSince(order.readyAt ?? order.statusChangedAt, now);
      return { minutes, detail: `Listo hace ${formatDuration(minutes)}`, late: false, progress: null };
    }
    default: {
      const minutes = minutesSince(order.outForDeliveryAt ?? order.statusChangedAt, now);
      return { minutes, detail: `En camino hace ${formatDuration(minutes)}`, late: false, progress: null };
    }
  }
}

function KitchenCard({
  order,
  now,
  prepTimeMinutes,
  busy,
  ghost,
  onOpen,
  onAdvance,
  onHandlePointerDown,
}: {
  order: KitchenOrder;
  now: number;
  prepTimeMinutes: number;
  busy?: boolean;
  ghost?: boolean;
  onOpen?: () => void;
  onAdvance?: (to: OrderStatus) => void;
  onHandlePointerDown?: (event: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  const next = nextStatus(order);
  const action = next ? ACTION_STYLE[next] : undefined;
  const timer = timerFor(order, now, prepTimeMinutes);
  return (
    <article
      data-card
      className={`rounded-card border-2 bg-surface p-3 shadow-lg ${ghost ? "border-brand opacity-90 shadow-2xl" : "border-border"} ${busy ? "opacity-60" : ""}`}
    >
      <div
        onPointerDown={onHandlePointerDown}
        className="flex cursor-grab touch-none select-none items-center gap-2 active:cursor-grabbing"
        aria-hidden="true"
      >
        <Icon name="grip" size={18} className="shrink-0 text-subtle" />
        <span className="tabular text-xl font-bold lg:text-lg min-[75rem]:text-xl xl:text-2xl">#{order.number}</span>
        {/* En tablets chicas se prioriza el cronómetro; la hora de alta está en el detalle. */}
        <span className="tabular hidden text-sm text-muted xl:inline">{formatTime(order.createdAt)}</span>
        <span
          className={`tabular ml-auto inline-flex shrink-0 items-center gap-1 text-sm font-semibold lg:text-xs min-[75rem]:text-sm ${timer.late ? "text-danger" : "text-brand"}`}
          title="Minutos en este estado"
        >
          <Icon name="clock" size={16} />
          {formatDuration(timer.minutes)}
        </span>
      </div>
      <button type="button" onClick={onOpen} className="mt-1 block w-full rounded-control text-left" aria-label={`Ver detalle del pedido ${order.number}`}>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <span className="truncate text-base font-semibold xl:text-lg">{order.customerFirstName}</span>
          <DeliveryBadge type={order.deliveryType} />
        </div>
        <ul className="mt-1.5 space-y-0.5 text-base leading-snug xl:text-lg">
          {order.items.map((item, index) => (
            <li key={index}>
              <span className="tabular font-bold">{item.quantity}</span> {item.productName}
              {item.variantName && <span className="text-muted"> · {item.variantName}</span>}
              {item.extras.length > 0 && <span className="block pl-5 text-sm text-warning">+ {item.extras.join(", ")}</span>}
              {item.comboComponents && (
                <span className="block pl-5 text-sm text-muted">
                  {item.comboComponents.map((c) => `${c.quantity} ${c.name}${c.variantName ? ` (${c.variantName})` : ""}`).join(" · ")}
                </span>
              )}
            </li>
          ))}
        </ul>
        {timer.detail && <p className="tabular mt-2 text-sm font-medium text-muted">{timer.detail}</p>}
        {order.kitchenNotes ? (
          <p className="mt-2 flex items-start gap-2 rounded-control bg-warning/15 px-2.5 py-1.5 text-sm font-medium text-warning">
            <Icon name="note" size={16} className="mt-0.5 shrink-0" />
            {order.kitchenNotes}
          </p>
        ) : (
          <p className="mt-2 flex items-center gap-2 text-sm text-subtle">
            <Icon name="note" size={16} /> Sin notas
          </p>
        )}
      </button>
      {timer.progress !== null && (
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuenow={Math.round(timer.progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Tiempo de preparación">
          <div className={`h-full rounded-full ${timer.late ? "bg-danger" : "bg-status-preparing"}`} style={{ width: `${timer.progress * 100}%` }} />
        </div>
      )}
      {timer.late && <p className="mt-1 text-xs font-semibold text-danger">Supera el tiempo estimado ({formatDuration(prepTimeMinutes)})</p>}
      {next && action && onAdvance && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onAdvance(next)}
          className={`mt-3 inline-flex h-12 w-full items-center justify-center gap-2 rounded-control text-base font-bold transition-colors disabled:opacity-60 lg:text-sm min-[75rem]:text-base ${action.className}`}
        >
          <Icon name={action.icon} size={20} />
          {busy ? "Guardando…" : NEXT_ACTION_LABELS[next]}
        </button>
      )}
    </article>
  );
}

/**
 * Tablero de cocina con polling (~2 s). Mover pedidos: arrastrando desde el encabezado de la tarjeta
 * (arrastre táctil propio con Pointer Events) o con el botón de cada tarjeta, que siempre está disponible.
 * El servidor valida cada transición; un 409 refresca el tablero.
 */
export function KitchenBoard({ fullDetails }: { fullDetails: boolean }) {
  const { data, offline, error, clockOffsetMs, refresh } = usePolling<BoardData>("/api/kitchen/board");
  const now = useNow(clockOffsetMs);
  const { toastNode, showToast } = useToast();
  const [busy, setBusy] = useState<Set<number>>(new Set());
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClick = useRef(false);

  const orders = useMemo(() => data?.items ?? [], [data]);
  const prepTime = data?.prepTimeMinutes ?? 25;
  const selected = orders.find((order) => order.id === selectedId) ?? null;
  // El gesto de arrastre puede durar varios ciclos de polling: al soltar se usa la lista más reciente.
  const ordersRef = useRef(orders);
  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);

  async function move(order: KitchenOrder, to: OrderStatus) {
    setBusy((current) => new Set(current).add(order.id));
    const result = await apiFetch<{ changed: boolean }>(`/api/orders/${order.id}/transitions`, {
      method: "POST",
      body: { to, version: order.version, origin: "KITCHEN" },
    });
    if (!result.ok) {
      showToast(
        result.status === 409 ? `Otra persona actualizó el pedido #${order.number}. Se refrescó el tablero.` : result.error.message,
        "error",
      );
    }
    await refresh();
    setBusy((current) => {
      const copy = new Set(current);
      copy.delete(order.id);
      return copy;
    });
  }

  // ── Arrastre táctil propio: se activa tras mover 8 px; la columna destino se detecta por coordenadas. ──
  function onHandlePointerDown(event: ReactPointerEvent<HTMLDivElement>, order: KitchenOrder) {
    if (busy.has(order.id) || event.button > 0) return;
    const card = event.currentTarget.closest("[data-card]") as HTMLElement | null;
    if (!card) return;
    const rect = card.getBoundingClientRect();
    event.currentTarget.setPointerCapture(event.pointerId);
    const state: DragState = {
      id: order.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      width: rect.width,
      x: event.clientX,
      y: event.clientY,
      active: false,
      over: null,
    };
    dragRef.current = state;
    const target = event.currentTarget;
    const onMove = (e: PointerEvent) => {
      const current = dragRef.current;
      if (!current || e.pointerId !== current.pointerId) return;
      const active = current.active || Math.hypot(e.clientX - current.startX, e.clientY - current.startY) > 8;
      const column = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-drop-status]");
      const updated = { ...current, x: e.clientX, y: e.clientY, active, over: (column?.dataset.dropStatus as OrderStatus | undefined) ?? null };
      dragRef.current = updated;
      if (active) setDrag(updated);
    };
    const onEnd = (e: PointerEvent) => {
      const current = dragRef.current;
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onEnd);
      target.removeEventListener("pointercancel", onEnd);
      dragRef.current = null;
      setDrag(null);
      if (!current?.active) return;
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 0);
      const latest = ordersRef.current.find((o) => o.id === current.id);
      const to = latest ? nextStatus(latest) : null;
      if (e.type === "pointerup" && latest && to && current.over === to) void move(latest, to);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onEnd);
    target.addEventListener("pointercancel", onEnd);
  }

  const dragged = drag ? orders.find((o) => o.id === drag.id) : undefined;
  const dropTarget = dragged ? nextStatus(dragged) : null;

  return (
    <>
      {(offline || error) && (
        <div role="alert" className="mb-4 flex items-center gap-3 rounded-control border border-danger/40 bg-danger/10 px-4 py-3 text-sm">
          <Icon name="wifi-off" size={20} className="shrink-0 text-danger" />
          {offline ? "Sin conexión con el servidor. Reintentando… Los cambios no se guardan hasta reconectar." : error}
        </div>
      )}
      {/* Con las 4 columnas lado a lado, llegan hasta el borde inferior de la pantalla (barra superior + título ≈ 12,5rem);
          de a dos (tablet parada) cada fila ocupa media pantalla, así se ven las 4 sin bajar. */}
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4 xl:gap-4">
        {COLUMNS.map((column) => {
          const items = orders.filter((order) => order.status === column.status);
          const isTarget = dropTarget === column.status;
          const dimmed = drag !== null && !isTarget && dragged?.status !== column.status;
          return (
            <section
              key={column.status}
              data-drop-status={column.status}
              aria-label={`${column.title}: ${items.length} pedidos`}
              className={`flex min-h-56 flex-col overflow-hidden rounded-card border-2 md:min-h-[calc((100dvh-13.25rem)/2)] lg:min-h-[calc(100dvh-12.5rem)] transition-opacity ${column.body} ${
                isTarget ? `${column.border} ${drag?.over === column.status ? "ring-4 ring-white/40" : ""}` : "border-transparent"
              } ${dimmed ? "opacity-40" : ""}`}
            >
              <header className={`flex items-center gap-2 px-3 py-3 text-white xl:gap-3 xl:px-4 ${column.header}`}>
                {/* Tablet acostada (lg hasta 1200 px): columnas angostas, sin ícono ni subtítulo para que entre el título. */}
                <Icon name={column.icon} size={24} className="shrink-0 lg:hidden min-[75rem]:block" />
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-lg font-bold leading-tight">{column.title}</h2>
                  <p className="truncate text-sm text-white/85 lg:hidden min-[75rem]:block">{column.subtitle}</p>
                </div>
                <span className="tabular grid size-9 place-items-center rounded-full bg-white/90 text-lg font-bold text-black">{items.length}</span>
              </header>
              <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-2 xl:max-h-[calc(100vh-15rem)] xl:p-3">
                {!data ? (
                  <div className="h-48 animate-pulse rounded-card bg-surface/60" aria-busy="true" />
                ) : items.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted">
                    <Icon name="inbox" size={32} />
                    <p className="text-sm">Sin pedidos en esta columna</p>
                  </div>
                ) : (
                  items.map((order) => (
                    <div key={order.id} className={drag?.id === order.id ? "opacity-30" : ""}>
                      <KitchenCard
                        order={order}
                        now={now}
                        prepTimeMinutes={prepTime}
                        busy={busy.has(order.id)}
                        onOpen={() => !suppressClick.current && setSelectedId(order.id)}
                        onAdvance={(to) => void move(order, to)}
                        onHandlePointerDown={(event) => onHandlePointerDown(event, order)}
                      />
                    </div>
                  ))
                )}
              </div>
            </section>
          );
        })}
      </div>

      {drag && dragged && (
        <div className="pointer-events-none fixed z-50 rotate-2" style={{ left: drag.x - drag.offsetX, top: drag.y - drag.offsetY, width: drag.width }}>
          <KitchenCard order={dragged} now={now} prepTimeMinutes={prepTime} ghost />
        </div>
      )}

      {selected && (
        <KitchenOrderPanel
          order={selected}
          now={now}
          fullDetails={fullDetails}
          busy={busy.has(selected.id)}
          onClose={() => setSelectedId(null)}
          onAdvance={(to) => void move(selected, to)}
        />
      )}
      {selectedId !== null && !selected && data && <ClosedNotice onClose={() => setSelectedId(null)} />}
      {toastNode}
    </>
  );
}

/** El pedido abierto salió del tablero (lo movió otra tablet): se cierra el panel con un aviso. */
function ClosedNotice({ onClose }: { onClose: () => void }) {
  return (
    <div role="status" className="fixed bottom-6 left-1/2 z-[70] flex -translate-x-1/2 items-center gap-3 rounded-control bg-surface-3 px-4 py-3 text-sm shadow-2xl">
      El pedido ya no está en cocina.
      <button type="button" onClick={onClose} className="h-11 rounded-control px-3 font-semibold text-brand hover:bg-surface-2">
        Cerrar
      </button>
    </div>
  );
}
