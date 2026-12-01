"use client";

import Link from "next/link";
import { DeliveryBadge, StatusBadge } from "@/components/orders/badges";
import { ACTION_STYLE } from "@/components/orders/order-style";
import { Icon } from "@/components/ui/Icon";
import { Drawer } from "@/components/ui/overlays";
import { minutesSince } from "@/lib/client/use-polling";
import { formatCents, formatDuration, formatTime } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { NEXT_ACTION_LABELS, nextStatus, type OrderStatus } from "@/lib/orders/status";
import type { KitchenOrder } from "@/lib/repositories/orders";

/**
 * Detalle lateral de un pedido en Cocina. Para KITCHEN el servidor no envía contacto ni importes,
 * así que esas secciones directamente no existen en los datos.
 */
export function KitchenOrderPanel({
  order,
  now,
  fullDetails,
  busy,
  onClose,
  onAdvance,
}: {
  order: KitchenOrder;
  now: number;
  fullDetails: boolean;
  busy: boolean;
  onClose: () => void;
  onAdvance: (to: OrderStatus) => void;
}) {
  const next = nextStatus(order);
  const action = next ? ACTION_STYLE[next] : undefined;
  const times: [string, string | null][] = [
    ["Realizado", order.createdAt],
    ["Confirmado", order.confirmedAt],
    ["En preparación", order.preparingAt],
    ["Listo", order.readyAt],
    ["Salió a reparto", order.outForDeliveryAt],
  ];

  return (
    <Drawer
      title={`Pedido #${order.number}`}
      onClose={onClose}
      footer={
        next && action ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAdvance(next)}
            className={`inline-flex h-12 w-full items-center justify-center gap-2 rounded-control text-base font-bold disabled:opacity-60 ${action.className}`}
          >
            <Icon name={action.icon} size={20} />
            {busy ? "Guardando…" : NEXT_ACTION_LABELS[next]}
          </button>
        ) : undefined
      }
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={order.status} />
          <DeliveryBadge type={order.deliveryType} />
          <span className="tabular inline-flex items-center gap-1 text-sm text-muted">
            <Icon name="clock" size={16} /> hace {formatDuration(minutesSince(order.statusChangedAt, now))} en este estado
          </span>
        </div>

        <section>
          <h3 className="mb-2 flex items-center gap-2 font-semibold">
            <Icon name="user" size={18} className="text-brand" />
            {order.contact?.customerName ?? order.customerFirstName}
          </h3>
          {order.contact && (
            <ul className="space-y-2 text-sm">
              <li className="flex items-center gap-3">
                <Icon name="phone" size={18} className="text-brand" />
                <span className="tabular">{formatPhone(order.contact.phone)}</span>
              </li>
              {order.contact.address && (
                <li className="flex items-start gap-3">
                  <Icon name="map-pin" size={18} className="mt-0.5 text-brand" />
                  <span>
                    {order.contact.address}
                    {order.contact.zoneName && <span className="block text-xs text-subtle">{order.contact.zoneName}</span>}
                    {order.contact.instructions && <span className="block text-xs text-muted">{order.contact.instructions}</span>}
                  </span>
                </li>
              )}
            </ul>
          )}
        </section>

        <section>
          <h3 className="mb-2 font-semibold">Productos</h3>
          <ul className="space-y-2">
            {order.items.map((item, index) => (
              <li key={index} className="rounded-control bg-surface-2 p-3 text-base">
                <span className="tabular font-bold">{item.quantity} ×</span> {item.productName}
                {item.variantName && <span className="text-muted"> · {item.variantName}</span>}
                {item.extras.length > 0 && <span className="block text-sm text-warning">+ {item.extras.join(", ")}</span>}
                {item.comboComponents?.map((component, i) => (
                  <span key={i} className="block pl-4 text-sm text-muted">
                    {component.quantity} {component.name}
                    {component.variantName && ` (${component.variantName})`}
                  </span>
                ))}
              </li>
            ))}
          </ul>
          {fullDetails && order.totalCents !== undefined && (
            <p className="mt-3 flex justify-between text-lg font-bold">
              <span>Total</span>
              <span className="tabular">{formatCents(order.totalCents)}</span>
            </p>
          )}
        </section>

        <section>
          <h3 className="mb-2 flex items-center gap-2 font-semibold">
            <Icon name="note" size={18} className="text-brand" /> Notas del pedido
          </h3>
          <p className={`rounded-control p-3 text-sm ${order.kitchenNotes ? "bg-warning/15 font-medium text-warning" : "bg-surface-2 text-subtle"}`}>
            {order.kitchenNotes || "Sin notas"}
          </p>
        </section>

        <section>
          <h3 className="mb-2 flex items-center gap-2 font-semibold">
            <Icon name="clock" size={18} className="text-brand" /> Tiempos
          </h3>
          <dl className="space-y-1.5 text-sm">
            {times
              .filter(([, value]) => value !== null)
              .map(([label, value]) => (
                <div key={label} className="flex justify-between">
                  <dt className="text-muted">{label}</dt>
                  <dd className="tabular font-medium">{formatTime(value!)}</dd>
                </div>
              ))}
          </dl>
        </section>

        {fullDetails && (
          <Link href={`/pedidos?pedido=${order.id}`} className="inline-flex h-11 items-center gap-2 rounded-control px-1 text-sm font-semibold text-brand hover:underline">
            Ver en Pedidos (pagos e historial) <Icon name="arrow-right" size={16} />
          </Link>
        )}
      </div>
    </Drawer>
  );
}
