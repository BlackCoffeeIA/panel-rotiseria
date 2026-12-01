import { STATUS_STYLE } from "@/components/orders/order-style";
import { Icon } from "@/components/ui/Icon";
import { DELIVERY_TYPE_LABELS, PAYMENT_STATUS_LABELS, STATUS_LABELS, type DeliveryType, type OrderStatus, type PaymentStatus } from "@/lib/orders/status";

export function StatusBadge({ status }: { status: OrderStatus }) {
  const style = STATUS_STYLE[status];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-control px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${style.badge}`}>
      <Icon name={style.icon} size={14} />
      {STATUS_LABELS[status]}
    </span>
  );
}

export function DeliveryBadge({ type }: { type: DeliveryType }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-control px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${
        type === "DELIVERY" ? "bg-brand-soft text-brand ring-brand/35" : "bg-accent-violet/15 text-accent-violet ring-accent-violet/35"
      }`}
    >
      <Icon name={type === "DELIVERY" ? "scooter" : "store"} size={14} />
      {DELIVERY_TYPE_LABELS[type]}
    </span>
  );
}

export function PaymentBadge({ status, paidCents, totalCents }: { status: PaymentStatus; paidCents: number; totalCents: number }) {
  const partial = status === "UNPAID" && paidCents > 0 && paidCents < totalCents;
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${
        status === "PAID" ? "bg-success/15 text-success ring-success/30" : partial ? "bg-warning/15 text-warning ring-warning/30" : "bg-surface-3 text-muted ring-border"
      }`}
    >
      {partial ? "Pago parcial" : PAYMENT_STATUS_LABELS[status]}
    </span>
  );
}

/** Pedido armado por el bot de WhatsApp: entra como "Nuevo" y lo confirma una persona. */
/** `compact`: en el celular solo el ícono (en tablas angostas), desde tablet con el texto. */
export function WhatsAppSourceBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-success/15 px-2 py-0.5 text-xs font-semibold text-success" title="Pedido tomado por el bot de WhatsApp">
      <Icon name="whatsapp" size={13} />
      <span className={compact ? "sr-only sm:not-sr-only" : undefined}>WhatsApp</span>
    </span>
  );
}
