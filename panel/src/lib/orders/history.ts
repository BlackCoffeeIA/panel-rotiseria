// Filtros del Historial. Módulo puro: lo usan la página (servidor), la vista y los tests.
// Las fechas son días del negocio (America/Argentina/Buenos_Aires) en formato YYYY-MM-DD.

import { addDays, businessDay, isDay } from "@/lib/business-days";
import { isDeliveryType, isOrderStatus, type DeliveryType, type OrderStatus } from "@/lib/orders/status";

export const HISTORY_VIEWS = ["orders", "changes"] as const;
export type HistoryView = (typeof HISTORY_VIEWS)[number];

/** Resultado del pedido. FINISHED = entregados y retirados; ACTIVE = todavía en curso. */
export const HISTORY_STATUS_FILTERS = ["FINISHED", "DELIVERED", "PICKED_UP", "CANCELLED", "ACTIVE"] as const;
export type HistoryStatusFilter = (typeof HISTORY_STATUS_FILTERS)[number];

export const HISTORY_STATUS_LABELS: Record<HistoryStatusFilter, string> = {
  FINISHED: "Finalizados (entregados y retirados)",
  DELIVERED: "Entregados",
  PICKED_UP: "Retirados",
  CANCELLED: "Cancelados",
  ACTIVE: "Todavía en curso",
};

/** Tipo de cambio en la vista de auditoría: CREATED = alta del pedido; si no, el estado nuevo. */
export type HistoryChangeFilter = "CREATED" | OrderStatus;

/** Quién hizo el cambio: id de usuario, el bot de WhatsApp o el sistema (sin persona). */
export type HistoryActorFilter = { kind: "USER"; userId: number } | { kind: "BOT" } | { kind: "SYSTEM" };

export interface HistoryFilters {
  view: HistoryView;
  from: string;
  to: string;
  status: HistoryStatusFilter | null;
  deliveryType: DeliveryType | null;
  change: HistoryChangeFilter | null;
  actor: HistoryActorFilter | null;
  q: string;
  page: number;
}

export const HISTORY_PAGE_SIZE = 25;
/** Rango por defecto: los últimos 7 días, hoy incluido. */
export const DEFAULT_RANGE_DAYS = 7;

/** Rango rápido: hoy, ayer o los últimos N días. */
export function quickRange(kind: "today" | "yesterday" | "7d" | "30d", now: Date = new Date()): { from: string; to: string } {
  const today = businessDay(now);
  if (kind === "today") return { from: today, to: today };
  if (kind === "yesterday") return { from: addDays(today, -1), to: addDays(today, -1) };
  return { from: addDays(today, kind === "7d" ? -6 : -29), to: today };
}

function parseActor(value: string | undefined): HistoryActorFilter | null {
  if (value === "BOT" || value === "SYSTEM") return { kind: value };
  if (value && /^\d{1,12}$/.test(value) && Number(value) > 0) return { kind: "USER", userId: Number(value) };
  return null;
}

export function actorParam(actor: HistoryActorFilter | null): string {
  if (!actor) return "";
  return actor.kind === "USER" ? String(actor.userId) : actor.kind;
}

/**
 * Lee los filtros de la URL. Valores desconocidos se ignoran (no fallan): la URL la arma la propia pantalla,
 * pero se puede editar a mano. Si "desde" es posterior a "hasta", se invierten.
 */
export function parseHistoryFilters(params: Record<string, string | undefined>, now: Date = new Date()): HistoryFilters {
  const defaults = { from: addDays(businessDay(now), -(DEFAULT_RANGE_DAYS - 1)), to: businessDay(now) };
  let from = isDay(params.from) ? params.from : defaults.from;
  let to = isDay(params.to) ? params.to : defaults.to;
  if (from > to) [from, to] = [to, from];
  const status = params.status;
  const change = params.change;
  return {
    view: params.view === "changes" ? "changes" : "orders",
    from,
    to,
    status: (HISTORY_STATUS_FILTERS as readonly string[]).includes(status ?? "") ? (status as HistoryStatusFilter) : null,
    deliveryType: isDeliveryType(params.deliveryType) ? params.deliveryType : null,
    change: change === "CREATED" || isOrderStatus(change) ? change : null,
    actor: parseActor(params.actor),
    q: (params.q ?? "").trim().slice(0, 80),
    page: Math.max(1, Math.min(10_000, Math.floor(Number(params.page)) || 1)),
  };
}

/** URL de la pantalla con los filtros dados (omite los vacíos y la página 1). */
export function historyHref(filters: HistoryFilters): string {
  const params = new URLSearchParams();
  if (filters.view === "changes") params.set("view", "changes");
  params.set("from", filters.from);
  params.set("to", filters.to);
  if (filters.view === "orders") {
    if (filters.status) params.set("status", filters.status);
    if (filters.deliveryType) params.set("deliveryType", filters.deliveryType);
  } else {
    if (filters.change) params.set("change", filters.change);
    if (filters.actor) params.set("actor", actorParam(filters.actor));
  }
  if (filters.q) params.set("q", filters.q);
  if (filters.page > 1) params.set("page", String(filters.page));
  return `/historial?${params}`;
}
