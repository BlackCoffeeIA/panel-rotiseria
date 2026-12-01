"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { ConfirmDialog, useToast } from "@/components/ui/overlays";
import { apiFetch } from "@/lib/client/api";
import { usePolling } from "@/lib/client/use-polling";
import { CONNECTION_LABELS, conversationTitle } from "@/lib/chat-display";
import { formatDateTime } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import type { SendProblem, WhatsAppStatus } from "@/lib/repositories/chats";

/** QR de vinculación (solo ADMIN): se pide aparte del estado y se renueva cuando WhatsApp genera uno nuevo. */
function QrImage({ refreshKey }: { refreshKey: string }) {
  const [qr, setQr] = useState<{ dataUrl: string | null } | null>(null);
  useEffect(() => {
    void (async () => {
      const result = await apiFetch<{ dataUrl: string | null }>("/api/whatsapp/qr");
      setQr(result.ok ? result.data : { dataUrl: null });
    })();
  }, [refreshKey]);
  if (!qr) return <div className="size-[300px] animate-pulse rounded-control bg-surface-2" />;
  if (!qr.dataUrl) return <p className="text-sm text-muted">Esperando un QR nuevo del bot…</p>;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- data URL generado en el servidor, no optimizable
    <img src={qr.dataUrl} alt="Código QR para vincular WhatsApp" width={300} height={300} className="rounded-control bg-white p-2" />
  );
}

/**
 * Configuración → WhatsApp. Todos los que ven Configuración ven el estado y los envíos a revisar;
 * solo ADMIN ve el QR y puede reconectar o cerrar la sesión (también se valida en el servidor).
 */
export function WhatsAppSettings({ canConnect, canManageMessages }: { canConnect: boolean; canManageMessages: boolean }) {
  const status = usePolling<WhatsAppStatus>("/api/whatsapp/status", 3000);
  const problems = usePolling<{ items: SendProblem[] }>("/api/whatsapp/problems", 5000);
  const { toastNode, showToast } = useToast();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [confirmResend, setConfirmResend] = useState<SendProblem | null>(null);
  const s = status.data;

  async function action(kind: "LOGOUT" | "RECONNECT") {
    const result = await apiFetch("/api/whatsapp/actions", { method: "POST", body: { action: kind } });
    if (result.ok) showToast(kind === "LOGOUT" ? "Cerrando la sesión… en unos segundos aparece un QR nuevo." : "Reconectando…");
    else showToast(result.error.message, "error");
    await status.refresh();
  }

  async function messageAction(problem: SendProblem, kind: "retry" | "discard") {
    const result = await apiFetch(`/api/messages/${problem.messageId}/${kind}`, {
      method: "POST",
      body: kind === "retry" ? { confirmUncertain: problem.status === "UNCERTAIN" } : undefined,
    });
    if (result.ok) showToast(kind === "retry" ? "Puesto en cola de nuevo." : "Descartado.");
    else showToast(result.error.message, "error");
    await problems.refresh();
  }

  const dot = !s ? "bg-subtle" : !s.botAlive || s.connection === "DISCONNECTED" || s.connection === "LOGGED_OUT" ? "bg-danger" : s.connection === "CONNECTED" ? "bg-success" : "bg-warning";

  return (
    <section id="whatsapp" className="mb-6 scroll-mt-24 rounded-card border border-border bg-surface p-5">
      <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold">
        <Icon name="whatsapp" size={20} className="text-brand" /> WhatsApp
      </h2>
      <p className="mb-4 rounded-control border border-warning/30 bg-warning/10 p-3 text-xs text-warning">
        Integración no oficial (Baileys): WhatsApp puede cerrar la sesión o restringir el número. Usá un número de prueba hasta validar.
      </p>
      <div className="grid gap-6 lg:grid-cols-[1fr_auto]">
        <dl className="space-y-2 text-sm">
          <div className="flex items-center gap-2 text-base font-semibold">
            <span className={`size-2.5 rounded-full ${dot}`} />
            {!s ? "Consultando…" : !s.botAlive ? "El bot no da señal" : CONNECTION_LABELS[s.connection]}
          </div>
          {s?.phoneE164 && (
            <div className="flex gap-2">
              <dt className="text-muted">Número vinculado:</dt>
              <dd className="tabular font-medium">{formatPhone(s.phoneE164)}</dd>
            </div>
          )}
          <div className="flex gap-2">
            <dt className="text-muted">Última señal del bot:</dt>
            <dd className="tabular">{s?.botLastSeenAt ? formatDateTime(s.botLastSeenAt) : "nunca"}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-muted">Mensajes en cola:</dt>
            <dd className="tabular">{s?.queue.pending ?? "—"}</dd>
          </div>
          {s?.lastError && s.connection !== "CONNECTED" && <p className="text-xs text-warning">{s.lastError}</p>}
          {s && !s.botAlive && (
            <p className="text-xs text-muted">
              Verificá que el servicio esté corriendo: <code className="rounded bg-surface-2 px-1">docker compose ps bot</code>. Mientras tanto, los mensajes quedan en cola.
            </p>
          )}
          {s?.pendingAction && <p className="text-xs text-muted">Orden enviada al bot: {s.pendingAction === "LOGOUT" ? "cerrar sesión" : "reconectar"}…</p>}
          {canConnect ? (
            <div className="flex flex-wrap gap-2 pt-2">
              <Button icon="refresh" onClick={() => void action("RECONNECT")} disabled={!s?.botAlive || Boolean(s?.pendingAction)}>
                Reconectar
              </Button>
              <Button icon="logout" className="text-danger" onClick={() => setConfirmLogout(true)} disabled={!s?.botAlive || Boolean(s?.pendingAction)}>
                Cerrar sesión / cambiar número
              </Button>
            </div>
          ) : (
            <p className="pt-2 text-xs text-subtle">Solo el administrador puede vincular WhatsApp, reconectar o cerrar la sesión.</p>
          )}
        </dl>
        {canConnect && s?.botAlive && s.connection === "QR_PENDING" && (
          <div className="flex flex-col items-center gap-2">
            <QrImage refreshKey={s.qrUpdatedAt ?? ""} />
            <p className="max-w-[300px] text-center text-xs text-muted">
              En el teléfono: WhatsApp → Dispositivos vinculados → Vincular un dispositivo, y escaneá este código. Se renueva solo.
            </p>
          </div>
        )}
      </div>

      <h3 className="mb-2 mt-6 font-semibold">Envíos a revisar</h3>
      {!problems.data ? (
        <div className="h-11 animate-pulse rounded-control bg-surface-2" />
      ) : problems.data.items.length === 0 ? (
        <p className="text-sm text-subtle">No hay envíos fallidos ni inciertos.</p>
      ) : (
        <ul className="divide-y divide-border/60 rounded-control border border-border">
          {problems.data.items.map((problem) => (
            <li key={problem.messageId} className="flex flex-wrap items-center gap-3 p-3 text-sm">
              <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${problem.status === "UNCERTAIN" ? "bg-warning/15 text-warning" : "bg-danger/15 text-danger"}`}>
                {problem.status === "UNCERTAIN" ? "Incierto" : "No enviado"}
              </span>
              <span className="min-w-0 flex-1">
                <Link href={`/chats?c=${problem.conversationId}`} className="font-medium hover:underline">
                  {conversationTitle(problem.contact)}
                </Link>
                {problem.orderNumber && <span className="text-muted"> · Pedido #{problem.orderNumber}</span>}
                <span className="block truncate text-xs text-muted">{problem.bodyPreview}</span>
                {problem.lastError && <span className="block text-xs text-subtle">{problem.lastError}</span>}
              </span>
              {canManageMessages && (
                <span className="flex gap-2">
                  <Button onClick={() => void messageAction(problem, "discard")}>Descartar</Button>
                  <Button onClick={() => (problem.status === "UNCERTAIN" ? setConfirmResend(problem) : void messageAction(problem, "retry"))}>
                    {problem.status === "UNCERTAIN" ? "Reenviar igual" : "Reintentar"}
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {confirmResend && (
        <ConfirmDialog
          title="¿Reenviar el mensaje?"
          message="Se cortó la conexión mientras se enviaba: puede que el cliente ya lo haya recibido. Revisá el chat en el teléfono antes de reenviarlo."
          confirmLabel="Reenviar igual"
          onCancel={() => setConfirmResend(null)}
          onConfirm={() => {
            const problem = confirmResend;
            setConfirmResend(null);
            void messageAction(problem, "retry");
          }}
        />
      )}
      {confirmLogout && (
        <ConfirmDialog
          title="Cerrar la sesión de WhatsApp"
          message="El teléfono deja de estar vinculado y no se reciben ni envían mensajes hasta escanear un QR nuevo (puede ser otro número)."
          confirmLabel="Cerrar sesión"
          onCancel={() => setConfirmLogout(false)}
          onConfirm={() => {
            setConfirmLogout(false);
            void action("LOGOUT");
          }}
        />
      )}
      {toastNode}
    </section>
  );
}
