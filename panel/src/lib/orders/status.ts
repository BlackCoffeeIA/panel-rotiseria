// Máquina de estados del pedido. Módulo puro: se usa en servidor, UI y tests.
// La UI solo la usa para decidir qué botones mostrar; la validación real ocurre en el servidor.

import type { Permission } from "@/lib/auth/permissions";

export const ORDER_STATUSES = [
  "NEW",
  "CONFIRMED",
  "PREPARING",
  "READY",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "PICKED_UP",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const DELIVERY_TYPES = ["DELIVERY", "PICKUP"] as const;
export type DeliveryType = (typeof DELIVERY_TYPES)[number];

export const PAYMENT_STATUSES = ["UNPAID", "PAID", "REFUNDED"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const ORDER_ORIGINS = ["PANEL", "KITCHEN", "BOT", "SYSTEM"] as const;
export type OrderOrigin = (typeof ORDER_ORIGINS)[number];

export const ORIGIN_LABELS: Record<OrderOrigin, string> = { PANEL: "Panel", KITCHEN: "Cocina", BOT: "Bot", SYSTEM: "Sistema" };

/** Quién hizo un cambio de estado: la persona, o el bot/sistema si no hay usuario. */
export function historyActorLabel(entry: { actorName: string | null; origin: OrderOrigin }): string {
  return entry.actorName ?? (entry.origin === "BOT" ? "Bot de WhatsApp" : "Sistema");
}

export const STATUS_LABELS: Record<OrderStatus, string> = {
  NEW: "Nuevo",
  CONFIRMED: "Confirmado",
  PREPARING: "En preparación",
  READY: "Listo",
  OUT_FOR_DELIVERY: "En delivery",
  DELIVERED: "Entregado",
  PICKED_UP: "Retirado",
  CANCELLED: "Cancelado",
};

export const DELIVERY_TYPE_LABELS: Record<DeliveryType, string> = {
  DELIVERY: "Delivery",
  PICKUP: "Retiro en local",
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  UNPAID: "Sin cobrar",
  PAID: "Pagado",
  REFUNDED: "Devuelto",
};

export const TERMINAL_STATUSES: readonly OrderStatus[] = ["DELIVERED", "PICKED_UP", "CANCELLED"];
/** Estados en los que todavía se pueden editar ítems y datos (antes de cocina). */
export const EDITABLE_STATUSES: readonly OrderStatus[] = ["NEW", "CONFIRMED"];
/** Estados que muestra el tablero de cocina. */
export const KITCHEN_STATUSES: readonly OrderStatus[] = ["CONFIRMED", "PREPARING", "READY", "OUT_FOR_DELIVERY"];

interface TransitionRule {
  from: OrderStatus;
  to: OrderStatus;
  permission: Permission;
  deliveryType?: DeliveryType;
  requiresReason?: boolean;
}

/** Única fuente de transiciones permitidas. Todo lo que no está acá → 422 INVALID_TRANSITION. */
export const TRANSITIONS: readonly TransitionRule[] = [
  { from: "NEW", to: "CONFIRMED", permission: "orders:write" },
  { from: "NEW", to: "CANCELLED", permission: "orders:write", requiresReason: true },
  { from: "CONFIRMED", to: "CANCELLED", permission: "orders:write", requiresReason: true },
  { from: "CONFIRMED", to: "PREPARING", permission: "kitchen:transition" },
  { from: "PREPARING", to: "READY", permission: "kitchen:transition" },
  { from: "PREPARING", to: "CANCELLED", permission: "orders:cancel-late", requiresReason: true },
  { from: "READY", to: "CANCELLED", permission: "orders:cancel-late", requiresReason: true },
  { from: "READY", to: "OUT_FOR_DELIVERY", permission: "kitchen:transition", deliveryType: "DELIVERY" },
  { from: "READY", to: "PICKED_UP", permission: "kitchen:transition", deliveryType: "PICKUP" },
  { from: "OUT_FOR_DELIVERY", to: "DELIVERED", permission: "kitchen:transition", deliveryType: "DELIVERY" },
];

export function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === "string" && (ORDER_STATUSES as readonly string[]).includes(value);
}

export function isDeliveryType(value: unknown): value is DeliveryType {
  return typeof value === "string" && (DELIVERY_TYPES as readonly string[]).includes(value);
}

export type TransitionCheck =
  | { ok: true; rule: TransitionRule }
  | { ok: false; reason: "INVALID_TRANSITION" | "FORBIDDEN" | "REASON_REQUIRED" };

/**
 * Valida una transición para un pedido y un verificador de permisos.
 * No contempla "mismo estado" (eso se resuelve antes como `changed: false`).
 */
export function checkTransition(
  order: { status: OrderStatus; deliveryType: DeliveryType },
  to: OrderStatus,
  hasPermission: (permission: Permission) => boolean,
  reason?: string | null,
): TransitionCheck {
  const rule = TRANSITIONS.find((r) => r.from === order.status && r.to === to);
  if (!rule || (rule.deliveryType && rule.deliveryType !== order.deliveryType)) return { ok: false, reason: "INVALID_TRANSITION" };
  if (!hasPermission(rule.permission)) return { ok: false, reason: "FORBIDDEN" };
  if (rule.requiresReason && !reason?.trim()) return { ok: false, reason: "REASON_REQUIRED" };
  return { ok: true, rule };
}

/** Próximo paso operativo (sin cancelaciones), o null si no hay. Para botones "avanzar". */
export function nextStatus(order: { status: OrderStatus; deliveryType: DeliveryType }): OrderStatus | null {
  const rule = TRANSITIONS.find(
    (r) => r.from === order.status && r.to !== "CANCELLED" && (!r.deliveryType || r.deliveryType === order.deliveryType),
  );
  return rule?.to ?? null;
}

/** Destinos de cancelación posibles desde el estado actual con los permisos dados. */
export function canCancel(order: { status: OrderStatus }, hasPermission: (permission: Permission) => boolean): boolean {
  const rule = TRANSITIONS.find((r) => r.from === order.status && r.to === "CANCELLED");
  return Boolean(rule && hasPermission(rule.permission));
}

/** Texto del botón para avanzar al estado `to`. */
export const NEXT_ACTION_LABELS: Partial<Record<OrderStatus, string>> = {
  CONFIRMED: "Confirmar pedido",
  PREPARING: "Pasar a preparación",
  READY: "Marcar listo",
  OUT_FOR_DELIVERY: "Enviar a delivery",
  DELIVERED: "Marcar entregado",
  PICKED_UP: "Marcar retirado",
};

/** Columna de timestamp que registra cuándo se entró a cada estado. */
export const STATUS_TIMESTAMP_COLUMN: Partial<Record<OrderStatus, string>> = {
  CONFIRMED: "confirmed_at",
  PREPARING: "preparing_at",
  READY: "ready_at",
  OUT_FOR_DELIVERY: "out_for_delivery_at",
  DELIVERED: "delivered_at",
  PICKED_UP: "picked_up_at",
  CANCELLED: "cancelled_at",
};
