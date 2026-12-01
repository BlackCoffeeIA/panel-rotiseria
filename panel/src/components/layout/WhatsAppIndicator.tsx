"use client";

import Link from "next/link";
import { usePolling } from "@/lib/client/use-polling";
import { CONNECTION_LABELS } from "@/lib/chat-display";
import type { WhatsAppStatus } from "@/lib/repositories/chats";

/** Estado real de WhatsApp en la barra superior (incluye si el bot no da señal y los mensajes en cola). */
export function WhatsAppIndicator({ href }: { href: string }) {
  const { data } = usePolling<WhatsAppStatus>("/api/whatsapp/status", 10_000);
  const label = !data ? "WhatsApp…" : !data.botAlive ? "Bot sin señal" : CONNECTION_LABELS[data.connection].replace("WhatsApp: ", "WhatsApp · ");
  const dot = !data
    ? "bg-subtle"
    : !data.botAlive || data.connection === "DISCONNECTED" || data.connection === "LOGGED_OUT"
      ? "bg-danger"
      : data.connection === "CONNECTED"
        ? "bg-success"
        : "bg-warning";
  const queued = data?.queue.pending ?? 0;
  const problems = data?.queue.problems ?? 0;
  return (
    <Link
      href={href}
      className="hidden min-h-11 items-center gap-2 whitespace-nowrap rounded-full border border-border bg-surface px-3 py-1.5 text-sm text-muted hover:bg-surface-2 md:inline-flex"
      title="Estado de la conexión de WhatsApp"
    >
      <span className={`size-2 rounded-full ${dot}`} />
      {label}
      {queued > 0 && <span className="tabular rounded-md bg-surface-3 px-1.5 text-xs">{queued} en cola</span>}
      {problems > 0 && <span className="tabular rounded-md bg-warning/20 px-1.5 text-xs text-warning">{problems} a revisar</span>}
    </Link>
  );
}
