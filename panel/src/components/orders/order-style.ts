import type { IconName } from "@/components/ui/Icon";
import type { OrderStatus } from "@/lib/orders/status";

// Colores semánticos por estado: rosa nuevo, naranja preparación,
// verde listo, azul delivery; gris para cerrados.

/** `badge`: insignia con tinte + borde; `stripe`: franja izquierda de la tarjeta de pedido. */
export const STATUS_STYLE: Record<OrderStatus, { badge: string; solid: string; border: string; stripe: string; icon: IconName }> = {
  NEW: { badge: "bg-brand-soft text-brand ring-brand/40", stripe: "bg-brand", solid: "bg-brand text-white hover:bg-brand-strong", border: "border-brand/70", icon: "clock" },
  CONFIRMED: { badge: "bg-status-new/15 text-status-new ring-status-new/40", stripe: "bg-status-new", solid: "bg-fill-new text-white hover:bg-fill-new/85", border: "border-status-new/70", icon: "orders" },
  PREPARING: { badge: "bg-status-preparing/15 text-status-preparing ring-status-preparing/40", stripe: "bg-status-preparing", solid: "bg-status-preparing text-black hover:bg-status-preparing/85", border: "border-status-preparing/70", icon: "flame" },
  READY: { badge: "bg-status-ready/15 text-status-ready ring-status-ready/40", stripe: "bg-status-ready", solid: "bg-status-ready text-black hover:bg-status-ready/85", border: "border-status-ready/70", icon: "check-circle" },
  OUT_FOR_DELIVERY: { badge: "bg-status-delivery/15 text-status-delivery ring-status-delivery/40", stripe: "bg-status-delivery", solid: "bg-fill-delivery text-white hover:bg-fill-delivery/85", border: "border-status-delivery/70", icon: "scooter" },
  DELIVERED: { badge: "bg-status-done/20 text-muted ring-status-done/40", stripe: "bg-status-done", solid: "bg-status-done text-white", border: "border-border", icon: "check-circle" },
  PICKED_UP: { badge: "bg-status-done/20 text-muted ring-status-done/40", stripe: "bg-status-done", solid: "bg-status-done text-white", border: "border-border", icon: "store" },
  CANCELLED: { badge: "bg-status-cancelled/15 text-status-cancelled ring-status-cancelled/40", stripe: "bg-status-cancelled", solid: "bg-status-cancelled text-white", border: "border-status-cancelled/50", icon: "x-circle" },
};

/** Botón para avanzar AL estado indicado: toma el color de la columna de destino. */
export const ACTION_STYLE: Partial<Record<OrderStatus, { className: string; icon: IconName }>> = {
  CONFIRMED: { className: "bg-brand text-white hover:bg-brand-strong", icon: "check-circle" },
  PREPARING: { className: "bg-fill-new text-white hover:bg-fill-new/85", icon: "flame" },
  READY: { className: "bg-status-preparing text-black hover:bg-status-preparing/85", icon: "check-circle" },
  OUT_FOR_DELIVERY: { className: "bg-status-ready text-black hover:bg-status-ready/85", icon: "scooter" },
  PICKED_UP: { className: "bg-status-ready text-black hover:bg-status-ready/85", icon: "store" },
  DELIVERED: { className: "bg-fill-delivery text-white hover:bg-fill-delivery/85", icon: "check-circle" },
};
