"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CustomerForm } from "@/components/customers/CustomerForm";
import { StatusBadge } from "@/components/orders/badges";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon, type IconName } from "@/components/ui/Icon";
import { ConfirmDialog, Modal, useToast } from "@/components/ui/overlays";
import { apiFetch } from "@/lib/client/api";
import { useLinkedSelection } from "@/lib/client/use-linked-selection";
import { usePolling } from "@/lib/client/use-polling";
import { CONNECTION_LABELS, contactCode, conversationTitle, SEND_STATUS_LABELS, type SendStatus } from "@/lib/chat-display";
import { formatTime, initials } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import type { OrderStatus } from "@/lib/orders/status";
import type { AiSettings } from "@/lib/repositories/ai";
import type { ChatMessage, ConversationDetail, ConversationListItem, WhatsAppStatus } from "@/lib/repositories/chats";
import type { CustomerListItem } from "@/lib/repositories/customers";

const dayFormat = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });
const todayKey = () => dayFormat.format(new Date());
const shortTime = (iso: string | null) => (iso ? (dayFormat.format(new Date(iso)) === todayKey() ? formatTime(iso) : dayFormat.format(new Date(iso))) : "");

const STATUS_ICON: Record<SendStatus, { icon: IconName; className: string }> = {
  PENDING: { icon: "clock", className: "text-muted" },
  SENT: { icon: "check-circle", className: "text-muted" },
  DELIVERED: { icon: "check-circle", className: "text-status-delivery" },
  READ: { icon: "check-circle", className: "text-success" },
  FAILED: { icon: "alert", className: "text-danger" },
  UNCERTAIN: { icon: "alert", className: "text-warning" },
};

const SOURCE_LABEL: Partial<Record<ChatMessage["source"], string>> = {
  NOTIFICATION: "Aviso automático",
  PHONE: "Desde el teléfono",
  BOT: "Respuesta automática (IA)",
};

function newRequestKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function ContactAvatar({ conversation }: { conversation: Pick<ConversationListItem, "customerName" | "profileName"> }) {
  const name = conversation.customerName ?? conversation.profileName;
  return (
    <span className="grid size-11 shrink-0 place-items-center rounded-full bg-surface-3 text-sm font-semibold">
      {name ? initials(name) || <Icon name="user" size={18} /> : <Icon name="user" size={18} />}
    </span>
  );
}

function subtitleOf(conversation: Pick<ConversationListItem, "id" | "phoneE164" | "customerName" | "profileName">): string {
  if (!conversation.phoneE164) return `${contactCode(conversation.id)} · número oculto`;
  return conversation.customerName || conversation.profileName ? formatPhone(conversation.phoneE164) : "Sin cliente vinculado";
}

/** Color de la burbuja según quién escribió: así se distingue de un vistazo la IA de una persona del local. */
function bubbleClass(message: ChatMessage): string {
  const edge = "border border-chat-edge";
  if (message.direction === "IN") return `${edge} rounded-bl-sm bg-chat-customer`;
  if (message.source === "BOT") return `${edge} rounded-br-sm bg-chat-ai text-chat-ai-fg`;
  if (message.source === "NOTIFICATION") return `${edge} rounded-br-sm bg-chat-notice text-chat-notice-fg`;
  return `${edge} rounded-br-sm bg-chat-human text-chat-human-fg`;
}

/** Burbujas salientes (color lleno): la etiqueta, la hora y los acuses toman el color del texto para leerse sobre el fondo. */
const isFilledBubble = (message: ChatMessage) => message.direction === "OUT";

/** Burbuja de mensaje con su estado de envío y acciones de reintento/descarte cuando hace falta. */
function MessageBubble({ message, onRetry, onDiscard }: { message: ChatMessage; onRetry: (message: ChatMessage) => void; onDiscard: (message: ChatMessage) => void }) {
  const outgoing = message.direction === "OUT";
  const status = message.sendStatus;
  const filled = isFilledBubble(message);
  const needsAction = outgoing && (message.outboundStatus === "DEAD" || message.outboundStatus === "UNCERTAIN" || message.outboundStatus === "SKIPPED");
  return (
    <li className={`flex ${outgoing ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm sm:max-w-[70%] ${bubbleClass(message)} ${message.type !== "TEXT" ? (filled ? "italic" : "italic text-muted") : ""}`}
      >
        {outgoing && SOURCE_LABEL[message.source] && <span className="mb-0.5 block text-xs font-semibold">{SOURCE_LABEL[message.source]}</span>}
        <p className="whitespace-pre-wrap break-words">{message.body}</p>
        <span className={`mt-1 flex items-center justify-end gap-1.5 text-[11px] ${filled ? "opacity-75" : "text-subtle"}`}>
          {outgoing && message.authorName && <span>{message.authorName} ·</span>}
          <span className="tabular">{formatTime(message.createdAt)}</span>
          {status && (
            <span className={`inline-flex items-center gap-0.5 ${filled && status !== "FAILED" && status !== "UNCERTAIN" ? "" : STATUS_ICON[status].className}`} title={SEND_STATUS_LABELS[status]}>
              <Icon name={STATUS_ICON[status].icon} size={13} />
              <span className="sr-only sm:not-sr-only">{SEND_STATUS_LABELS[status]}</span>
            </span>
          )}
        </span>
        {message.error && status !== "SENT" && status !== "DELIVERED" && status !== "READ" && (
          <span className={`mt-1 block text-xs ${status === "UNCERTAIN" ? "text-warning" : "text-danger"}`}>{message.error}</span>
        )}
        {needsAction && (
          <span className="mt-2 flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => onDiscard(message)} className="h-11 rounded-control px-3 text-xs font-semibold text-muted hover:bg-surface-3">
              Descartar
            </button>
            <button type="button" onClick={() => onRetry(message)} className="h-11 rounded-control bg-surface-3 px-3 text-xs font-semibold hover:bg-surface-2">
              {message.outboundStatus === "UNCERTAIN" ? "Reenviar igual" : "Reintentar"}
            </button>
          </span>
        )}
      </div>
    </li>
  );
}

/** Vincular la conversación a un cliente existente o crearlo con los datos que se conocen. */
function LinkCustomerModal({ conversation, onClose, onLinked }: { conversation: ConversationDetail; onClose: () => void; onLinked: (message: string) => void }) {
  const [q, setQ] = useState(conversation.phoneE164 ? conversation.phoneE164.slice(-8) : (conversation.profileName ?? ""));
  const [results, setResults] = useState<CustomerListItem[]>([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (q.trim().length < 2) return;
    const timer = setTimeout(async () => {
      const result = await apiFetch<{ items: CustomerListItem[] }>(`/api/customers?q=${encodeURIComponent(q.trim())}`);
      if (result.ok) setResults(result.data.items.slice(0, 6));
    }, 300);
    return () => clearTimeout(timer);
  }, [q]);

  async function link(customerId: number) {
    const result = await apiFetch(`/api/conversations/${conversation.id}`, { method: "PATCH", body: { customerId } });
    if (!result.ok) return setError(result.error.message);
    onLinked("Conversación vinculada al cliente.");
  }

  return (
    <Modal title="Vincular a un cliente" onClose={onClose}>
      <div className="space-y-3">
        {!conversation.phoneE164 && (
          <p className="rounded-control border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
            WhatsApp no muestra el número de este contacto. Vinculalo solo si estás seguro de quién es.
          </p>
        )}
        <div className="relative">
          <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar cliente por nombre o teléfono…"
            aria-label="Buscar cliente"
            className="h-11 w-full rounded-control border border-border bg-surface-2 pl-10 pr-3 text-sm focus:border-brand focus:outline-none"
          />
        </div>
        <ul className="divide-y divide-border/60 rounded-control border border-border">
          {results.length === 0 ? (
            <li className="p-3 text-sm text-muted">Sin resultados.</li>
          ) : (
            results.map((customer) => (
              <li key={customer.id}>
                <button type="button" onClick={() => void link(customer.id)} className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-surface-2">
                  <span className="font-medium">{customer.fullName}</span>
                  <span className="tabular text-muted">{formatPhone(customer.phoneE164)}</span>
                </button>
              </li>
            ))
          )}
        </ul>
        <Button icon="plus" className="w-full" onClick={() => setCreating(true)}>
          Crear cliente nuevo
        </Button>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>
      {creating && (
        <CustomerForm
          initial={{ fullName: conversation.profileName ?? "", phone: conversation.phoneE164 ?? "" }}
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            void link(id);
          }}
          onOpenExisting={(id) => {
            setCreating(false);
            void link(id);
          }}
        />
      )}
    </Modal>
  );
}

/** Pedidos del cliente vinculado para asociar uno a la conversación. */
function LinkOrderModal({ conversation, onClose, onLinked }: { conversation: ConversationDetail; onClose: () => void; onLinked: (message: string) => void }) {
  const [orders, setOrders] = useState<{ id: number; number: number; status: OrderStatus; createdAt: string }[] | null>(null);
  useEffect(() => {
    void (async () => {
      const result = await apiFetch<{ items: { id: number; number: number; status: OrderStatus; createdAt: string }[] }>(`/api/customers/${conversation.customerId}/orders`);
      setOrders(result.ok ? result.data.items.slice(0, 8) : []);
    })();
  }, [conversation.customerId]);

  async function link(orderId: number | null) {
    const result = await apiFetch(`/api/conversations/${conversation.id}`, { method: "PATCH", body: { orderId } });
    if (result.ok) onLinked(orderId ? "Pedido vinculado." : "Pedido desvinculado.");
  }

  return (
    <Modal title="Vincular un pedido" onClose={onClose}>
      {orders === null ? (
        <div className="h-11 animate-pulse rounded-control bg-surface-2" />
      ) : orders.length === 0 ? (
        <p className="text-sm text-muted">El cliente todavía no tiene pedidos.</p>
      ) : (
        <ul className="divide-y divide-border/60 rounded-control border border-border">
          {orders.map((order) => (
            <li key={order.id}>
              <button type="button" onClick={() => void link(order.id)} className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-surface-2">
                <span className="tabular font-semibold">#{order.number}</span>
                <span className="tabular text-muted">{shortTime(order.createdAt)}</span>
                <span className="ml-auto">
                  <StatusBadge status={order.status} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {conversation.order && (
        <Button variant="ghost" className="mt-3 w-full" onClick={() => void link(null)}>
          Desvincular el pedido #{conversation.order.number}
        </Button>
      )}
    </Modal>
  );
}

/** IA/Humano por conversación. Botones de 44 px (táctil). */
function ModeToggle({ mode, disabled, onChange }: { mode: "AI" | "HUMAN"; disabled: boolean; onChange: (mode: "AI" | "HUMAN") => void }) {
  return (
    <div role="group" aria-label="Quién responde este chat" className="inline-flex overflow-hidden rounded-control border border-border">
      {(["AI", "HUMAN"] as const).map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={mode === option}
          disabled={disabled}
          onClick={() => mode !== option && onChange(option)}
          className={`inline-flex h-11 items-center gap-1.5 px-3 text-sm font-semibold transition-colors disabled:opacity-60 ${
            mode === option ? (option === "AI" ? "bg-brand text-white" : "bg-surface-3 text-fg") : "text-muted hover:bg-surface-2"
          }`}
        >
          <Icon name={option === "AI" ? "sparkles" : "user"} size={16} />
          {option === "AI" ? "IA" : "Humano"}
        </button>
      ))}
    </div>
  );
}

function ConversationPane({
  conversationId,
  whatsapp,
  ai,
  canWrite,
  onBack,
  onChanged,
}: {
  conversationId: number;
  whatsapp: WhatsAppStatus | null;
  ai: AiSettings | null;
  canWrite: boolean;
  onBack: () => void;
  onChanged: () => void;
}) {
  const detail = usePolling<ConversationDetail>(`/api/conversations/${conversationId}`);
  const conversation = detail.data;
  const { toastNode, showToast } = useToast();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [modal, setModal] = useState<"customer" | "order" | null>(null);
  const [confirmRetry, setConfirmRetry] = useState<ChatMessage | null>(null);
  const [savingMode, setSavingMode] = useState(false);
  const pendingKey = useRef<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const lastMessageId = conversation?.messages.at(-1)?.id;

  // Al abrir y cuando llegan mensajes nuevos: bajar al final y marcar como leída.
  useEffect(() => {
    listRef.current?.lastElementChild?.scrollIntoView({ block: "end" });
    if (canWrite && conversation && conversation.unreadCount > 0) {
      void apiFetch(`/api/conversations/${conversationId}/read`, { method: "POST" }).then(onChanged);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo cuando cambia el último mensaje o se abre otra conversación
  }, [lastMessageId, conversationId]);

  async function send() {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    // La misma clave se reutiliza si el envío falla por red y se reintenta: no se duplica el mensaje.
    pendingKey.current ??= newRequestKey();
    const result = await fetch(`/api/conversations/${conversationId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": pendingKey.current },
      body: JSON.stringify({ body }),
    }).catch(() => null);
    setSending(false);
    if (!result) return showToast("Sin conexión con el servidor. Reintentá.", "error");
    if (!result.ok) {
      const payload = await result.json().catch(() => ({}));
      return showToast(payload?.error?.message ?? "No se pudo enviar.", "error");
    }
    pendingKey.current = null;
    setDraft("");
    if (conversation?.mode === "AI") showToast("Respondiste vos: la IA quedó en pausa en este chat.");
    await detail.refresh();
    onChanged();
  }

  async function patchConversation(body: { mode?: "AI" | "HUMAN"; needsHuman?: false }, message: string) {
    setSavingMode(true);
    const result = await apiFetch(`/api/conversations/${conversationId}`, { method: "PATCH", body });
    setSavingMode(false);
    if (!result.ok) return showToast(result.error.message, "error");
    showToast(message);
    await detail.refresh();
    onChanged();
  }

  const aiActive = Boolean(ai?.enabled && ai.bot.ready);

  function changeMode(mode: "AI" | "HUMAN") {
    if (mode === "HUMAN") return void patchConversation({ mode }, "Modo humano: la IA no responde en este chat.");
    void patchConversation(
      { mode },
      aiActive
        ? "IA activada en este chat: responde sola a los mensajes nuevos."
        : "Chat en modo IA, pero la IA está apagada en Configuración: no va a responder hasta que la active un administrador.",
    );
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  }

  async function retry(message: ChatMessage, confirmUncertain: boolean) {
    const result = await apiFetch(`/api/messages/${message.id}/retry`, { method: "POST", body: { confirmUncertain } });
    if (result.ok) showToast("Mensaje puesto en cola de nuevo.");
    else showToast(result.error.message, "error");
    await detail.refresh();
    onChanged();
  }

  async function discard(message: ChatMessage) {
    const result = await apiFetch(`/api/messages/${message.id}/discard`, { method: "POST" });
    if (result.ok) showToast("Mensaje descartado.");
    else showToast(result.error.message, "error");
    await detail.refresh();
    onChanged();
  }

  const connected = whatsapp?.connection === "CONNECTED" && whatsapp.botAlive;

  return (
    <section className="flex h-full min-h-0 flex-col" aria-label="Conversación">
      {!conversation ? (
        <div className="flex-1 animate-pulse bg-surface/50" aria-busy="true" />
      ) : (
        <>
          <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-2 sm:gap-y-3 sm:py-3">
            <button type="button" onClick={onBack} className="grid size-11 place-items-center rounded-control text-muted hover:bg-surface-2 lg:hidden" aria-label="Volver a la bandeja">
              <Icon name="arrow-right" size={20} className="rotate-180" />
            </button>
            <ContactAvatar conversation={conversation} />
            <div className="min-w-0 flex-1">
              <h2 className="truncate font-semibold">{conversationTitle(conversation)}</h2>
              <p className="truncate text-xs text-muted">
                {subtitleOf(conversation)}
                {conversation.customerName && conversation.profileName && conversation.profileName !== conversation.customerName && ` · WhatsApp: ${conversation.profileName}`}
              </p>
            </div>
            {!canWrite && (
              <span className="rounded-full bg-surface-3 px-2.5 py-1 text-xs font-medium text-muted">{conversation.mode === "AI" ? "Modo IA" : "Modo humano"}</span>
            )}
            {canWrite && (
              // Segunda fila: quién responde (IA / Humano) y vínculos. Así el nombre del contacto nunca queda tapado.
              // En el celular es una sola fila que se desliza con el dedo, para dejar más lugar a los mensajes.
              <div className="-mx-4 flex w-[calc(100%+2rem)] items-center gap-2 overflow-x-auto px-4 [&>*]:shrink-0 sm:mx-0 sm:w-full sm:flex-wrap sm:overflow-visible sm:px-0">
                <ModeToggle mode={conversation.mode} disabled={savingMode} onChange={changeMode} />
                {conversation.customerId ? (
                  <Link href={`/clientes?cliente=${conversation.customerId}`} className="inline-flex h-11 items-center gap-1.5 rounded-control border border-border px-3 text-sm font-medium hover:bg-surface-2">
                    <Icon name="user" size={16} /> Ver cliente
                  </Link>
                ) : (
                  <Button icon="user" onClick={() => setModal("customer")}>
                    Vincular cliente
                  </Button>
                )}
                {conversation.order ? (
                  <span className="inline-flex items-center gap-1">
                    <Link href={`/pedidos?pedido=${conversation.order.id}`} className="inline-flex h-11 items-center gap-2 rounded-control border border-border px-3 text-sm font-medium hover:bg-surface-2">
                      Pedido #{conversation.order.number} <StatusBadge status={conversation.order.status} />
                    </Link>
                    <button type="button" onClick={() => setModal("order")} className="grid size-11 place-items-center rounded-control text-muted hover:bg-surface-2" aria-label="Cambiar pedido vinculado">
                      <Icon name="edit" size={16} />
                    </button>
                  </span>
                ) : (
                  conversation.customerId && (
                    <Button icon="orders" onClick={() => setModal("order")}>
                      Vincular pedido
                    </Button>
                  )
                )}
              </div>
            )}
          </header>

          {conversation.needsHuman && (
            <div role="status" className="flex flex-wrap items-center gap-2 border-b border-warning/40 bg-warning/15 px-4 py-2 text-sm">
              <Icon name="alert" size={18} className="shrink-0 text-warning" />
              <span className="min-w-0 flex-1">
                <strong className="text-warning">Necesita atención.</strong> {conversation.needsHumanReason ?? "La IA derivó la conversación a una persona."}
              </span>
              {canWrite && (
                <Button onClick={() => void patchConversation({ needsHuman: false }, "Conversación marcada como atendida.")} disabled={savingMode}>
                  Marcar como atendida
                </Button>
              )}
            </div>
          )}

          {conversation.mode === "AI" && !conversation.needsHuman && !aiActive && ai && (
            <p role="status" className="flex items-center gap-2 border-b border-border bg-surface-2 px-4 py-2 text-xs text-muted">
              <Icon name="sparkles" size={16} />
              Este chat está en modo IA, pero la IA está apagada en Configuración: nadie responde automáticamente.
            </p>
          )}

          {!connected && (
            <p role="status" className="flex items-center gap-2 border-b border-warning/30 bg-warning/10 px-4 py-2 text-xs text-warning">
              <Icon name="wifi-off" size={16} />
              {(whatsapp && !whatsapp.botAlive ? "El bot no da señal" : whatsapp ? CONNECTION_LABELS[whatsapp.connection] : "Consultando WhatsApp").replace(/…$/, "")}. Los
              mensajes quedan en cola y salen al reconectar.
            </p>
          )}

          <ul ref={listRef} className="flex-1 space-y-2 overflow-y-auto px-4 py-4" aria-live="polite">
            {conversation.messages.length === 0 ? (
              <li className="py-10 text-center text-sm text-muted">Todavía no hay mensajes.</li>
            ) : (
              conversation.messages.map((message) => (
                <MessageBubble
                  key={message.id}
                  message={message}
                  onRetry={(m) => (m.outboundStatus === "UNCERTAIN" ? setConfirmRetry(m) : void retry(m, false))}
                  onDiscard={(m) => void discard(m)}
                />
              ))
            )}
          </ul>

          {canWrite && (
            <footer className="flex items-end gap-2 border-t border-border p-3">
              <textarea
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  pendingKey.current = null;
                }}
                onKeyDown={onKeyDown}
                rows={2}
                maxLength={4096}
                placeholder="Escribí un mensaje…"
                title="Enter envía · Shift+Enter agrega una línea"
                aria-label="Mensaje"
                className="min-h-11 flex-1 resize-none rounded-control border border-border bg-surface-2 px-3 py-2.5 text-sm placeholder:text-subtle focus:border-brand focus:outline-none"
              />
              <Button variant="primary" icon="arrow-right" onClick={() => void send()} disabled={sending || !draft.trim()} aria-label="Enviar mensaje">
                {sending ? "Enviando…" : "Enviar"}
              </Button>
            </footer>
          )}

          {modal === "customer" && (
            <LinkCustomerModal
              conversation={conversation}
              onClose={() => setModal(null)}
              onLinked={async (message) => {
                setModal(null);
                showToast(message);
                await detail.refresh();
                onChanged();
              }}
            />
          )}
          {modal === "order" && conversation.customerId && (
            <LinkOrderModal
              conversation={conversation}
              onClose={() => setModal(null)}
              onLinked={async (message) => {
                setModal(null);
                showToast(message);
                await detail.refresh();
              }}
            />
          )}
          {confirmRetry && (
            <ConfirmDialog
              title="¿Reenviar el mensaje?"
              message="Se cortó la conexión mientras se enviaba: puede que el cliente ya lo haya recibido. Revisá el chat en el teléfono antes de reenviarlo."
              confirmLabel="Reenviar igual"
              onCancel={() => setConfirmRetry(null)}
              onConfirm={() => {
                const message = confirmRetry;
                setConfirmRetry(null);
                void retry(message, true);
              }}
            />
          )}
        </>
      )}
      {toastNode}
    </section>
  );
}

/** Bandeja de WhatsApp (dos paneles en escritorio; uno a la vez en pantallas chicas). Polling ~2 s. */
export function ChatsView({ canWrite, initialConversationId }: { canWrite: boolean; initialConversationId: number | null }) {
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [selectedId, setSelectedId] = useLinkedSelection(initialConversationId);

  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const url = useMemo(() => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (unreadOnly) params.set("unread", "1");
    if (attentionOnly) params.set("attention", "1");
    return `/api/conversations${params.size ? `?${params}` : ""}`;
  }, [q, unreadOnly, attentionOnly]);
  const list = usePolling<{ items: ConversationListItem[] }>(url);
  const status = usePolling<WhatsAppStatus>("/api/whatsapp/status", 5000);
  const ai = usePolling<AiSettings>("/api/ai/settings", 10_000);
  const items = list.data?.items ?? [];
  const attentionCount = items.filter((item) => item.needsHuman).length;

  return (
    <div className="grid h-[calc(100dvh-12rem)] min-h-[32rem] grid-cols-1 overflow-hidden rounded-card border border-border bg-surface lg:grid-cols-[22rem_minmax(0,1fr)]">
      <aside className={`flex min-h-0 flex-col border-border lg:border-r ${selectedId !== null ? "hidden lg:flex" : "flex"}`} aria-label="Bandeja de conversaciones">
        <div className="space-y-2 border-b border-border p-3">
          <div className="relative">
            <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Nombre, teléfono o código…"
              aria-label="Buscar conversaciones"
              className="h-11 w-full rounded-control border border-border bg-surface-2 pl-10 pr-3 text-sm placeholder:text-subtle focus:border-brand focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={unreadOnly}
              onClick={() => setUnreadOnly((value) => !value)}
              className={`inline-flex h-11 items-center gap-2 rounded-control border px-3 text-sm ${unreadOnly ? "border-brand bg-brand-soft" : "border-border text-muted hover:bg-surface-2"}`}
            >
              <Icon name="inbox" size={16} /> No leídos
            </button>
            <button
              type="button"
              aria-pressed={attentionOnly}
              onClick={() => setAttentionOnly((value) => !value)}
              className={`inline-flex h-11 items-center gap-2 rounded-control border px-3 text-sm ${attentionOnly ? "border-warning bg-warning/15 text-warning" : "border-border text-muted hover:bg-surface-2"}`}
            >
              <Icon name="alert" size={16} /> Necesita atención
              {!attentionOnly && attentionCount > 0 && <span className="tabular rounded-full bg-warning px-1.5 text-[11px] font-bold text-black">{attentionCount}</span>}
            </button>
          </div>
        </div>
        {(list.offline || list.error) && (
          <p role="alert" className="flex items-center gap-2 bg-danger/10 px-3 py-2 text-xs text-danger">
            <Icon name="wifi-off" size={14} /> {list.offline ? "Sin conexión. Reintentando…" : list.error}
          </p>
        )}
        <ul className="flex-1 overflow-y-auto">
          {!list.data ? (
            Array.from({ length: 6 }, (_, i) => <li key={i} className="m-3 h-14 animate-pulse rounded-control bg-surface-2" />)
          ) : items.length === 0 ? (
            <li className="p-6 text-center text-sm text-muted">{q || unreadOnly || attentionOnly ? "Sin resultados." : "Todavía no hay conversaciones."}</li>
          ) : (
            items.map((conversation) => (
              <li key={conversation.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(conversation.id)}
                  aria-current={selectedId === conversation.id}
                  className={`flex w-full items-center gap-3 border-b border-border/60 px-3 py-3 text-left hover:bg-surface-2 ${selectedId === conversation.id ? "bg-surface-2" : ""}`}
                >
                  <ContactAvatar conversation={conversation} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className={`truncate ${conversation.unreadCount > 0 ? "font-bold" : "font-medium"}`}>{conversationTitle(conversation)}</span>
                        {conversation.mode === "AI" && <Icon name="sparkles" size={14} className="shrink-0 text-brand" aria-label="Modo IA" />}
                      </span>
                      <span className="tabular shrink-0 text-xs text-subtle">{shortTime(conversation.lastMessageAt)}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="truncate text-xs text-muted">
                        {conversation.lastMessageDirection === "OUT" && "Vos: "}
                        {conversation.lastMessagePreview ?? subtitleOf(conversation)}
                      </span>
                      {conversation.hasProblems && <Icon name="alert" size={14} className="shrink-0 text-warning" aria-label="Envíos con problemas" />}
                      {conversation.needsHuman && (
                        <span className="shrink-0 rounded-md bg-warning/15 px-1.5 text-[11px] font-semibold text-warning">Atención</span>
                      )}
                      {conversation.unreadCount > 0 && (
                        <span className="tabular ml-auto grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-success px-1.5 text-[11px] font-bold text-black">
                          {conversation.unreadCount}
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      </aside>
      <div className={`min-h-0 min-w-0 ${selectedId === null ? "hidden lg:block" : "block"}`}>
        {selectedId === null ? (
          <div className="grid h-full place-items-center p-6">
            <EmptyState icon="chats" title="Elegí una conversación" description="Los mensajes de WhatsApp aparecen acá. Respondé desde el panel: el mensaje sale cuando el bot lo confirma." />
          </div>
        ) : (
          <ConversationPane
            key={selectedId}
            conversationId={selectedId}
            whatsapp={status.data}
            ai={ai.data}
            canWrite={canWrite}
            onBack={() => setSelectedId(null)}
            onChanged={() => void list.refresh()}
          />
        )}
      </div>
    </div>
  );
}
