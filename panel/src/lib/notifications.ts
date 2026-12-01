// Campanita de notificaciones. Módulo puro: arma los avisos a partir de lo que sigue pendiente en la base
// (chat derivado, pedido sin confirmar, transferencia sin cobrar, envío fallido, gasto de IA). El panel registra cada aviso la primera vez que
// lo ve (tabla `notifications`) y lo sigue mostrando aunque se resuelva —marcado "Resuelto"— hasta que la persona
// toca "Borrar notificaciones" (el borrado es manual).

import type { Permission } from "@/lib/auth/permissions";
import { conversationTitle } from "@/lib/chat-display";
import { formatCents } from "@/lib/format";

export type NotificationKind = "NEEDS_HUMAN" | "NEW_ORDER" | "TRANSFER_PENDING" | "SEND_PROBLEM" | "AI_BUDGET";

export interface NotificationItem {
  /** Estable mientras el aviso siga pendiente (la UI la usa para saber cuáles ya vio). */
  key: string;
  kind: NotificationKind;
  /** "danger" = hay que actuar ya; "warning" = revisar. */
  tone: "danger" | "warning";
  title: string;
  detail: string;
  /** Momento del hecho (para ordenar y para "nuevo desde la última vez que abriste la campanita"). */
  at: string;
  href: string;
}

/** Lo que arma `buildNotifications`: los avisos pendientes ahora. */
export interface PendingNotifications {
  items: NotificationItem[];
  /** Total real de pendientes (la lista se recorta a los más recientes de cada tipo). */
  total: number;
}

/** Aviso tal como lo ve la campanita: registrado, con su estado actual. */
export interface NotificationEntry extends NotificationItem {
  /** Ya no está pendiente (se atendió el chat, se confirmó el pedido…): se muestra atenuado hasta que se borre. */
  resolved: boolean;
}

export interface NotificationsSnapshot {
  items: NotificationEntry[];
  /** Avisos sin borrar (la lista muestra los más recientes, hasta NOTIFICATIONS_LIST_LIMIT). */
  total: number;
  /** Cuántos siguen pendientes. */
  pending: number;
}

/** Permiso que exige cada tipo de aviso (además de `notifications:read`). */
export const NOTIFICATION_KIND_PERMISSION = {
  NEEDS_HUMAN: "chats:read",
  NEW_ORDER: "orders:read",
  TRANSFER_PENDING: "orders:read",
  SEND_PROBLEM: "chats:read",
  AI_BUDGET: "whatsapp:status",
} as const satisfies Record<NotificationKind, Permission>;

/** Avisos que muestra la campanita (los más recientes). */
export const NOTIFICATIONS_LIST_LIMIT = 50;
/** Los avisos registrados se borran de la base pasado este tiempo (contienen nombres de clientes). */
export const NOTIFICATIONS_RETENTION_DAYS = 30;

/** A partir de este porcentaje del límite diario se avisa que la IA está por cortarse. */
export const AI_BUDGET_WARN_PERCENT = 80;
/** Máximo de avisos que se listan por tipo (el contador muestra el total). */
export const NOTIFICATIONS_PER_KIND = 10;

interface Contact {
  id: number;
  customerName: string | null;
  profileName: string | null;
  phoneE164: string | null;
}

export interface NotificationSources {
  needsHuman: { items: (Contact & { reason: string | null; at: string })[]; total: number } | null;
  newOrders: { items: { id: number; number: number; customerName: string; totalCents: number; at: string }[]; total: number } | null;
  /** Pedidos por WhatsApp a pagar con transferencia que siguen sin cobrar. */
  transfers: { items: { id: number; number: number; customerName: string; totalCents: number; at: string }[]; total: number } | null;
  sendProblems: {
    items: { messageId: number; conversationId: number; status: "DEAD" | "UNCERTAIN"; kind: "MANUAL" | "NOTIFICATION"; orderNumber: number | null; contact: Contact; at: string }[];
    total: number;
  } | null;
  ai: { enabled: boolean; dailyBudgetMicros: number; costMicros: number; lastRunAt: string | null; day: string } | null;
}

/** Porcentaje del límite diario de IA ya gastado (entero, sin tope); null si no hay límite. */
export function aiBudgetPercent(costMicros: number, budgetMicros: number): number | null {
  if (budgetMicros <= 0) return null;
  return Math.floor((costMicros / budgetMicros) * 100);
}

/**
 * Lista ordenada (más reciente primero). Cada fuente es null cuando el rol no tiene permiso para verla.
 */
export function buildNotifications(sources: NotificationSources): PendingNotifications {
  const items: NotificationItem[] = [];
  let total = 0;

  if (sources.needsHuman) {
    total += sources.needsHuman.total;
    for (const c of sources.needsHuman.items) {
      items.push({
        key: `chat-${c.id}-${c.at}`,
        kind: "NEEDS_HUMAN",
        tone: "danger",
        title: "Chat: necesita atención",
        detail: `${conversationTitle(c)} · ${c.reason ?? "La IA derivó la conversación a una persona."}`,
        at: c.at,
        href: `/chats?c=${c.id}`,
      });
    }
  }

  if (sources.newOrders) {
    total += sources.newOrders.total;
    for (const o of sources.newOrders.items) {
      items.push({
        key: `order-${o.id}`,
        kind: "NEW_ORDER",
        tone: "danger",
        title: `Pedido nuevo por WhatsApp #${o.number}`,
        detail: `${o.customerName} · ${formatCents(o.totalCents)} · falta confirmarlo`,
        at: o.at,
        href: `/pedidos?pedido=${o.id}`,
      });
    }
  }

  if (sources.transfers) {
    total += sources.transfers.total;
    for (const o of sources.transfers.items) {
      items.push({
        key: `transfer-${o.id}`,
        kind: "TRANSFER_PENDING",
        tone: "warning",
        title: `Pago por transferencia #${o.number}`,
        detail: `${o.customerName} · ${formatCents(o.totalCents)} · verificá que llegue la transferencia y registrá el cobro`,
        at: o.at,
        href: `/pedidos?pedido=${o.id}`,
      });
    }
  }

  if (sources.sendProblems) {
    total += sources.sendProblems.total;
    for (const p of sources.sendProblems.items) {
      const what = p.kind === "NOTIFICATION" ? `Aviso${p.orderNumber ? ` del pedido #${p.orderNumber}` : ""}` : "Mensaje";
      items.push({
        key: `send-${p.messageId}-${p.status}`,
        kind: "SEND_PROBLEM",
        tone: "warning",
        title: p.status === "DEAD" ? "Un mensaje no se pudo enviar" : "Un mensaje quedó sin confirmar",
        detail: `${what} a ${conversationTitle(p.contact)} · ${p.status === "DEAD" ? "reintentalo o descartalo" : "revisá si llegó antes de reenviar"}`,
        at: p.at,
        href: `/chats?c=${p.conversationId}`,
      });
    }
  }

  const ai = sources.ai;
  const percent = ai && ai.enabled ? aiBudgetPercent(ai.costMicros, ai.dailyBudgetMicros) : null;
  if (ai && percent !== null && percent >= AI_BUDGET_WARN_PERCENT) {
    const reached = percent >= 100;
    total += 1;
    items.push({
      key: `ai-${ai.day}-${reached ? "limit" : "warn"}`,
      kind: "AI_BUDGET",
      tone: reached ? "danger" : "warning",
      title: reached ? "La IA llegó al límite de gasto de hoy" : `La IA ya usó el ${percent} % del límite de hoy`,
      detail: reached ? "Los chats nuevos pasan a una persona hasta mañana o hasta que subas el límite." : "Al llegar al 100 % los chats pasan a una persona.",
      at: ai.lastRunAt ?? `${ai.day}T03:00:00.000Z`,
      href: "/configuracion#ia",
    });
  }

  items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return { items, total };
}

/** Avisos pendientes posteriores a la última vez que se abrió la campanita (sin marca = todos son nuevos). */
export function unseenCount(items: (NotificationItem & { resolved?: boolean })[], seenAt: string | null): number {
  return items.filter((item) => !item.resolved && (!seenAt || item.at > seenAt)).length;
}

/** Siempre relativo, para que la lista se lea pareja: "recién", "hace 5 min", "hace 2 h", "hace 1 día", "hace 3 días". */
export function timeAgo(iso: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return "recién";
  if (minutes < 60) return `hace ${minutes} min`;
  if (minutes < 24 * 60) return `hace ${Math.floor(minutes / 60)} h`;
  const days = Math.floor(minutes / (24 * 60));
  return `hace ${days} ${days === 1 ? "día" : "días"}`;
}

/** Marca a guardar al abrir la campanita: el aviso más reciente visto (con la hora del servidor, no la del equipo). */
export function newestAt(items: NotificationItem[]): string | null {
  return items.reduce<string | null>((max, item) => (max === null || item.at > max ? item.at : max), null);
}
