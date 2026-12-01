"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";
import { apiFetch } from "@/lib/client/api";
import { useNow, usePolling } from "@/lib/client/use-polling";
import { newestAt, timeAgo, unseenCount, type NotificationKind, type NotificationsSnapshot } from "@/lib/notifications";

const POLL_MS = 5_000;
// Preferencia del navegador (no de la cuenta): hasta qué aviso se vio. Si no está disponible, todo cuenta como nuevo.
const SEEN_KEY = "panel:notifications-seen-at";

const KIND_ICON: Record<NotificationKind, IconName> = {
  NEEDS_HUMAN: "chats",
  NEW_ORDER: "orders",
  TRANSFER_PENDING: "cash",
  SEND_PROBLEM: "alert",
  AI_BUDGET: "sparkles",
};

const TONE_CLASS = {
  danger: "bg-danger/15 text-danger",
  warning: "bg-warning/15 text-warning",
} as const;

// Marca de lo visto como "almacén externo": localStorage (sincroniza pestañas) con copia en memoria por si el
// navegador no deja guardar (ventana privada); en ese caso solo se pierde al recargar.
let memorySeen: string | null = null;
const seenListeners = new Set<() => void>();

function readSeen(): string | null {
  try {
    return window.localStorage.getItem(SEEN_KEY) ?? memorySeen;
  } catch {
    return memorySeen;
  }
}

function writeSeen(value: string) {
  memorySeen = value;
  try {
    window.localStorage.setItem(SEEN_KEY, value);
  } catch {
    // Sin almacenamiento: queda la copia en memoria.
  }
  seenListeners.forEach((listener) => listener());
}

function subscribeSeen(listener: () => void) {
  seenListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    seenListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/**
 * Campanita de la barra superior: chats derivados, pedidos de WhatsApp sin confirmar, envíos fallidos y gasto de IA.
 * Los avisos no se van solos: al resolverse quedan marcados "Resuelto" hasta que la persona toca
 * "Borrar notificaciones" o la ✕ de cada uno. El número es lo que hay en la lista; rosa si hay algo pendiente nuevo
 * desde la última vez que se abrió.
 */
export function NotificationBell() {
  const { data, offline, error, clockOffsetMs, refresh } = usePolling<NotificationsSnapshot>("/api/notifications", POLL_MS);
  const now = useNow(clockOffsetMs, 30_000);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  // ✕ de un aviso: se oculta enseguida y, si el servidor falla, vuelve a aparecer con el error.
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const seenAt = useSyncExternalStore(subscribeSeen, readSeen, () => null);
  // Marca vigente al abrir: los avisos posteriores se muestran como "Nuevo" mientras el panel está abierto.
  const [seenWhenOpened, setSeenWhenOpened] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const items = (data?.items ?? []).filter((item) => !dismissed.has(item.key));
  const total = Math.max(0, (data?.total ?? 0) - ((data?.items ?? []).length - items.length));
  const resolvedCount = items.filter((item) => item.resolved).length;
  const pendingCount = items.length - resolvedCount;
  const unseen = unseenCount(items, seenAt);
  const newest = newestAt(items);

  function close() {
    setOpen(false);
    setConfirming(false);
    setClearError(null);
  }

  function toggle() {
    if (open) return close();
    setSeenWhenOpened(seenAt);
    setOpen(true);
  }

  async function clearAll() {
    setClearing(true);
    setClearError(null);
    const result = await apiFetch<{ ok: true }>("/api/notifications/clear", { method: "POST" });
    setClearing(false);
    if (!result.ok) {
      setClearError(result.error.message);
      return;
    }
    setConfirming(false);
    await refresh();
  }

  async function dismiss(key: string) {
    setClearError(null);
    setDismissed((current) => new Set(current).add(key));
    const result = await apiFetch<{ ok: true }>("/api/notifications/dismiss", { method: "POST", body: { key } });
    if (!result.ok) setClearError(result.error.message);
    else await refresh();
    setDismissed((current) => {
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  }

  // Con el panel abierto, todo lo que se muestra (también lo que llega mientras tanto) queda visto.
  useEffect(() => {
    if (open && newest && (!seenAt || newest > seenAt)) writeSeen(newest);
  }, [open, newest, seenAt]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
        button.current?.focus();
      }
    };
    const onPointer = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  const label = total === 0 ? "Notificaciones: no hay" : `Notificaciones: ${total}${unseen > 0 ? `, ${unseen} nuevas` : ""}`;
  const summary = [pendingCount > 0 && `${pendingCount} ${pendingCount === 1 ? "pendiente" : "pendientes"}`, resolvedCount > 0 && `${resolvedCount} ${resolvedCount === 1 ? "resuelta" : "resueltas"}`]
    .filter(Boolean)
    .join(" · ");

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={label}
        title="Notificaciones"
        className={`relative grid size-11 place-items-center rounded-control transition-colors hover:bg-surface-2 hover:text-fg text-fg ${open ? "bg-surface-2" : ""}`}
      >
        <Icon name="bell" size={22} />
        {total > 0 && (
          <span
            className={`tabular absolute right-0.5 top-0.5 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-bold ring-2 ring-bg ${
              unseen > 0 ? "bg-brand text-white" : "bg-status-done text-white"
            }`}
          >
            {total > 99 ? "99+" : total}
          </span>
        )}
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {unseen > 0 ? `${unseen} ${unseen === 1 ? "notificación nueva" : "notificaciones nuevas"}` : ""}
      </span>

      {open && (
        <div
          role="dialog"
          aria-label="Notificaciones"
          className="fixed inset-x-4 top-16 z-40 flex max-h-[min(75vh,38rem)] flex-col overflow-hidden rounded-card border border-border bg-surface shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96"
        >
          <header className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-3">
            <h2 className="text-base font-semibold">Notificaciones</h2>
            <span className="text-xs text-subtle">{summary || "No hay"}</span>
          </header>
          {offline && data && <p className="border-b border-border bg-danger/10 px-4 py-2 text-xs text-fg">Sin conexión: puede no estar al día.</p>}
          {!data ? (
            <p className="px-4 py-8 text-center text-sm text-subtle">
              {error ? `No se pudieron cargar los avisos: ${error} Se reintenta solo.` : offline ? "Sin conexión con el servidor. Se reintenta solo." : "Cargando…"}
            </p>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <Icon name="check-circle" size={28} className="text-success" />
              <p className="text-sm font-medium">No hay notificaciones</p>
              <p className="text-xs text-subtle">Acá vas a ver los chats que piden una persona, los pedidos de WhatsApp sin confirmar y los mensajes que no salieron.</p>
            </div>
          ) : (
            <ul className="flex-1 overflow-y-auto">
              {items.map((item) => {
                const isNew = !item.resolved && (!seenWhenOpened || item.at > seenWhenOpened);
                return (
                  <li key={item.key} className="group relative border-b border-border/60 last:border-0 hover:bg-surface-2">
                    <Link href={item.href} onClick={close} className={`flex gap-3 py-3 pl-4 pr-11 ${item.resolved ? "opacity-60 group-hover:opacity-100" : ""}`}>
                      <span className={`grid size-9 shrink-0 place-items-center rounded-full ${item.resolved ? "bg-surface-3 text-muted" : TONE_CLASS[item.tone]}`}>
                        <Icon name={KIND_ICON[item.kind]} size={18} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-semibold">{item.title}</span>
                          <span className="tabular shrink-0 text-xs text-subtle">{timeAgo(item.at, now)}</span>
                        </span>
                        <span className="mt-0.5 line-clamp-2 block text-xs text-muted">{item.detail}</span>
                        {item.resolved ? (
                          <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-semibold text-success">
                            <Icon name="check-circle" size={12} /> Resuelto
                          </span>
                        ) : (
                          isNew && <span className="mt-1 inline-block rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-semibold text-brand">Nuevo</span>
                        )}
                      </span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => dismiss(item.key)}
                      aria-label={`Borrar notificación: ${item.title}`}
                      title="Borrar esta notificación"
                      className="absolute right-0 top-0 grid size-11 place-items-center rounded-full text-subtle hover:text-fg"
                    >
                      <Icon name="close" size={16} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {data && total > items.length && (
            <p className="border-t border-border px-4 py-2 text-xs text-subtle">Se muestran las {items.length} más recientes de {total}.</p>
          )}
          {items.length > 0 && (
            <footer className="border-t border-border p-3">
              {clearError && <p className="mb-2 text-xs text-danger">{clearError}</p>}
              {confirming ? (
                <div className="space-y-2">
                  <p className="text-sm">
                    ¿Borrar {total === 1 ? "la notificación" : `las ${total} notificaciones`}?{" "}
                    <span className="text-xs text-subtle">
                      {pendingCount > 0 ? "Los pedidos y chats pendientes siguen en sus pantallas. " : ""}Solo se borran para vos.
                    </span>
                  </p>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setConfirming(false)} disabled={clearing} className="h-11 flex-1 rounded-control border border-border text-sm font-semibold text-muted hover:bg-surface-2 hover:text-fg">
                      Cancelar
                    </button>
                    <button type="button" onClick={clearAll} disabled={clearing} className="h-11 flex-1 rounded-control bg-brand text-sm font-semibold text-white hover:bg-brand-strong disabled:opacity-60">
                      {clearing ? "Borrando…" : "Sí, borrar"}
                    </button>
                  </div>
                </div>
              ) : (
                <button type="button" onClick={() => setConfirming(true)} className="flex h-11 w-full items-center justify-center gap-2 rounded-control border border-border text-sm font-semibold text-muted hover:bg-surface-2 hover:text-fg">
                  <Icon name="trash" size={16} /> Borrar notificaciones
                </button>
              )}
            </footer>
          )}
        </div>
      )}
    </div>
  );
}
