"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { DeliveryBadge, PaymentBadge, StatusBadge, WhatsAppSourceBadge } from "@/components/orders/badges";
import type { OrdersPermissions } from "@/components/orders/OrdersView";
import { ACTION_STYLE } from "@/components/orders/order-style";
import { Button } from "@/components/ui/Button";
import { MoneyInput, SelectField, TextAreaField, TextField } from "@/components/ui/forms";
import { Icon } from "@/components/ui/Icon";
import { Drawer, Modal } from "@/components/ui/overlays";
import { apiFetch } from "@/lib/client/api";
import { formatCents, formatDateTime, formatWhen } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { balanceDue } from "@/lib/orders/pricing";
import { EDITABLE_STATUSES, historyActorLabel, NEXT_ACTION_LABELS, nextStatus, ORIGIN_LABELS, STATUS_LABELS, TERMINAL_STATUSES, type OrderStatus } from "@/lib/orders/status";
import type { OrderDetail } from "@/lib/repositories/orders";

function PaymentModal({
  order,
  paymentMethods,
  onClose,
  onSaved,
}: {
  order: OrderDetail;
  paymentMethods: { code: string; name: string }[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const balance = balanceDue(order.totalCents, order.paidCents);
  const [amountCents, setAmountCents] = useState<number | null>(balance);
  const [method, setMethod] = useState(paymentMethods.some((m) => m.code === order.paymentMethod) ? order.paymentMethod : (paymentMethods[0]?.code ?? ""));
  const [reference, setReference] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    const result = await apiFetch(`/api/orders/${order.id}/payments`, { method: "POST", body: { amountCents, paymentMethod: method, reference } });
    setSaving(false);
    if (result.ok) return onSaved(`Cobro de ${formatCents(amountCents ?? 0)} registrado.`);
    setErrors(result.error.details?.fields ?? {});
    setMessage(result.error.message);
  }

  return (
    <Modal
      title={`Registrar cobro · #${order.number}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={save} disabled={saving || amountCents === null || amountCents <= 0}>
            {saving ? "Guardando…" : "Registrar cobro"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="rounded-control bg-surface-2 p-3 text-sm">
          Saldo pendiente: <strong className="tabular">{formatCents(balance)}</strong> de {formatCents(order.totalCents)}
        </p>
        <div>
          <span className="mb-1.5 block text-sm font-medium">Importe cobrado</span>
          <MoneyInput valueCents={amountCents} onChange={setAmountCents} ariaLabel="Importe cobrado" invalid={Boolean(errors.amountCents)} />
          {errors.amountCents && <p className="mt-1 text-xs text-danger">{errors.amountCents}</p>}
        </div>
        <SelectField label="Método" value={method} error={errors.paymentMethod} onChange={(e) => setMethod(e.target.value)}>
          {paymentMethods.map((m) => (
            <option key={m.code} value={m.code}>
              {m.name}
            </option>
          ))}
        </SelectField>
        <TextField label="Referencia (opcional)" value={reference} maxLength={100} placeholder="N.º de operación, comprobante…" error={errors.reference} onChange={(e) => setReference(e.target.value)} />
        <p className="text-xs text-subtle">Registrá el cobro solo cuando lo hayas comprobado. Los cobros no se pueden editar ni borrar.</p>
        {message && (
          <p role="alert" className="rounded-control border border-danger/40 bg-danger/10 px-3 py-2 text-sm">
            {message}
          </p>
        )}
      </div>
    </Modal>
  );
}

function CancelModal({ order, onClose, onDone }: { order: OrderDetail; onClose: () => void; onDone: (ok: boolean, message: string) => void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function confirm() {
    setSaving(true);
    const result = await apiFetch(`/api/orders/${order.id}/transitions`, { method: "POST", body: { to: "CANCELLED", version: order.version, reason, origin: "PANEL" } });
    setSaving(false);
    if (result.ok) return onDone(true, `Pedido #${order.number} cancelado.`);
    if (result.status === 422 && result.error.details?.fields?.reason) return setError(result.error.details.fields.reason);
    onDone(false, result.status === 409 ? "Otra persona actualizó el pedido. Revisá su estado actual." : result.error.message);
  }

  return (
    <Modal
      title={`Cancelar pedido #${order.number}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Volver</Button>
          <Button variant="danger" onClick={confirm} disabled={saving || !reason.trim()}>
            {saving ? "Cancelando…" : "Cancelar pedido"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-muted">Esta acción no se puede deshacer. El pedido sale de cocina y queda en el historial.</p>
        {order.paidCents > 0 && (
          <p role="alert" className="rounded-control border border-warning/40 bg-warning/10 p-3 text-sm text-warning">
            Este pedido tiene {formatCents(order.paidCents)} cobrados. Las devoluciones todavía no se registran en el sistema: gestioná la devolución por fuera.
          </p>
        )}
        <TextAreaField label="Motivo (obligatorio)" value={reason} maxLength={300} error={error ?? undefined} placeholder="Cliente desistió, sin stock…" onChange={(e) => setReason(e.target.value)} />
      </div>
    </Modal>
  );
}

/** Detalle lateral del pedido: se recarga cuando el listado detecta un cambio. */
export function OrderDetailPanel({
  orderId,
  changeKey,
  permissions,
  paymentMethods,
  onClose,
  onEdit,
  onChanged,
  onError,
  readOnly = false,
}: {
  orderId: number;
  changeKey: string;
  permissions: OrdersPermissions;
  /** Historial: sin avanzar, editar ni cancelar (los cobros siguen según permiso). */
  readOnly?: boolean;
  paymentMethods: { code: string; name: string }[];
  onClose: () => void;
  onEdit: () => void;
  onChanged: (message: string) => Promise<void> | void;
  onError: (message: string) => void;
}) {
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [modal, setModal] = useState<"payment" | "cancel" | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await apiFetch<OrderDetail>(`/api/orders/${orderId}`);
    if (!result.ok) return setLoadError(result.error.message);
    setOrder(result.data);
  }, [orderId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga del detalle y recarga cuando el listado detecta cambios
    void load();
  }, [load, changeKey]);

  async function advance(to: OrderStatus) {
    if (!order) return;
    setBusy(true);
    const result = await apiFetch(`/api/orders/${order.id}/transitions`, { method: "POST", body: { to, version: order.version, origin: "PANEL" } });
    setBusy(false);
    if (result.ok) await onChanged(`Pedido #${order.number}: ${STATUS_LABELS[to]}.`);
    else onError(result.status === 409 ? "Otra persona actualizó el pedido. Se recargó la información." : result.error.message);
    await load();
  }

  const next = order && !readOnly ? nextStatus(order) : null;
  const canAdvance = next !== null && (next !== "CONFIRMED" || permissions.canWrite);
  const action = next ? ACTION_STYLE[next] : undefined;
  const cancellable =
    order !== null && !readOnly && ((["NEW", "CONFIRMED"].includes(order.status) && permissions.canWrite) || (["PREPARING", "READY"].includes(order.status) && permissions.canCancelLate));
  const editable = order !== null && !readOnly && permissions.canWrite && EDITABLE_STATUSES.includes(order.status) && order.paidCents === 0;
  const canPay = order !== null && permissions.canPay && order.status !== "CANCELLED" && order.paidCents < order.totalCents;

  return (
    <Drawer
      title={order ? `Pedido #${order.number}` : "Pedido"}
      onClose={onClose}
      footer={
        order && (canAdvance || editable || cancellable) ? (
          <div className="flex w-full flex-col gap-2">
            {canAdvance && next && action && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void advance(next)}
                className={`inline-flex h-12 w-full items-center justify-center gap-2 rounded-control text-base font-bold disabled:opacity-60 ${action.className}`}
              >
                <Icon name={action.icon} size={20} />
                {busy ? "Guardando…" : NEXT_ACTION_LABELS[next]}
              </button>
            )}
            <div className="flex gap-2">
              {editable && (
                <Button icon="edit" className="flex-1" onClick={onEdit}>
                  Editar pedido
                </Button>
              )}
              {cancellable && (
                <Button icon="x-circle" className="flex-1 text-danger" onClick={() => setModal("cancel")}>
                  Cancelar pedido
                </Button>
              )}
            </div>
          </div>
        ) : order && readOnly && !TERMINAL_STATUSES.includes(order.status) ? (
          <Link
            href={`/pedidos?pedido=${order.id}`}
            className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-control bg-brand text-base font-bold text-white hover:opacity-90"
          >
            <Icon name="orders" size={20} /> Abrir en Pedidos
          </Link>
        ) : undefined
      }
    >
      {loadError ? (
        <p role="alert" className="rounded-control border border-danger/40 bg-danger/10 p-3 text-sm">
          {loadError}
        </p>
      ) : !order ? (
        <div className="space-y-3" aria-busy="true">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-11 animate-pulse rounded-control bg-surface-2" />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={order.status} />
            <DeliveryBadge type={order.deliveryType} />
            {order.source === "WHATSAPP" && <WhatsAppSourceBadge />}
            <span className="tabular inline-flex items-center gap-1 text-sm text-muted">
              <Icon name="clock" size={16} /> {formatWhen(order.createdAt)}
            </span>
          </div>

          {order.source === "WHATSAPP" && order.status === "NEW" && !readOnly && (
            <p className="rounded-control border border-success/40 bg-success/10 p-3 text-sm">
              El bot tomó este pedido por WhatsApp y el cliente confirmó el resumen. Revisalo y confirmalo para que pase a cocina.
            </p>
          )}

          {order.status === "CANCELLED" && order.cancelReason && (
            <p className="rounded-control border border-status-cancelled/40 bg-status-cancelled/10 p-3 text-sm">
              <strong>Cancelado:</strong> {order.cancelReason}
            </p>
          )}

          <section className="space-y-2 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-base font-semibold">
                <Icon name="user" size={18} className="text-brand" />
                {order.customerName}
              </span>
              <Link href={`/clientes?cliente=${order.customerId}`} className="inline-flex h-11 items-center rounded-control px-2 text-sm font-semibold text-brand hover:underline">
                Ver cliente
              </Link>
            </div>
            <p className="tabular flex items-center gap-2">
              <Icon name="phone" size={18} className="text-brand" /> {formatPhone(order.customerPhone)}
            </p>
            {order.deliveryAddress && (
              <div className="flex items-start gap-2">
                <Icon name="map-pin" size={18} className="mt-0.5 shrink-0 text-brand" />
                <div>
                  {order.deliveryAddress}
                  {order.deliveryZoneName && <span className="block text-xs text-subtle">Zona: {order.deliveryZoneName}</span>}
                  {order.deliveryInstructions && <span className="block text-xs text-muted">{order.deliveryInstructions}</span>}
                </div>
              </div>
            )}
          </section>

          <section>
            <h3 className="mb-2 font-semibold">Productos ({order.items.reduce((n, item) => n + item.quantity, 0)})</h3>
            <ul className="divide-y divide-border/60 text-sm">
              {order.items.map((item) => (
                <li key={item.id} className="flex justify-between gap-3 py-2">
                  <span>
                    <span className="tabular font-semibold">{item.quantity} ×</span> {item.productName}
                    {item.variantName && <span className="text-muted"> · {item.variantName}</span>}
                    {item.extras.length > 0 && (
                      <span className="block text-xs text-muted">+ {item.extras.map((e) => `${e.name} (${formatCents(e.priceCents)})`).join(", ")}</span>
                    )}
                    {item.comboComponents && (
                      <span className="block text-xs text-subtle">{item.comboComponents.map((c) => `${c.quantity} ${c.name}${c.variantName ? ` (${c.variantName})` : ""}`).join(" · ")}</span>
                    )}
                  </span>
                  <span className="tabular shrink-0">{formatCents(item.lineTotalCents)}</span>
                </li>
              ))}
            </ul>
            <dl className="mt-2 space-y-1 border-t border-border pt-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted">Subtotal</dt>
                <dd className="tabular">{formatCents(order.subtotalCents)}</dd>
              </div>
              {order.deliveryType === "DELIVERY" && (
                <div className="flex justify-between">
                  <dt className="text-muted">Envío</dt>
                  <dd className="tabular">{formatCents(order.deliveryFeeCents)}</dd>
                </div>
              )}
              <div className="flex justify-between text-xl font-bold">
                <dt>Total</dt>
                <dd className="tabular">{formatCents(order.totalCents)}</dd>
              </div>
            </dl>
          </section>

          <section className="rounded-card border border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-semibold">
                <Icon name="cash" size={18} className="text-brand" /> {order.paymentMethodName}
              </span>
              <PaymentBadge status={order.paymentStatus} paidCents={order.paidCents} totalCents={order.totalCents} />
            </div>
            {order.payments.length > 0 && (
              <ul className="mt-3 space-y-1 text-sm">
                {order.payments.map((payment) => (
                  <li key={payment.id} className="flex justify-between gap-2 text-muted">
                    <span>
                      {formatDateTime(payment.createdAt)} · {payment.paymentMethodName}
                      {payment.reference && ` · ${payment.reference}`}
                      {payment.recordedBy && <span className="block text-xs text-subtle">Registró: {payment.recordedBy}</span>}
                    </span>
                    <span className="tabular font-medium text-fg">{formatCents(payment.amountCents)}</span>
                  </li>
                ))}
              </ul>
            )}
            {order.paidCents > 0 && order.paidCents < order.totalCents && (
              <p className="mt-2 text-sm text-warning">Saldo pendiente: {formatCents(order.totalCents - order.paidCents)}</p>
            )}
            {canPay && (
              <Button variant="secondary" icon="plus" className="mt-3 w-full" onClick={() => setModal("payment")}>
                Registrar cobro
              </Button>
            )}
          </section>

          <section>
            <h3 className="mb-2 flex items-center gap-2 font-semibold">
              <Icon name="note" size={18} className="text-brand" /> Notas para cocina
            </h3>
            <p className={`rounded-control p-3 text-sm ${order.kitchenNotes ? "bg-warning/15 text-warning" : "bg-surface-2 text-subtle"}`}>{order.kitchenNotes || "Sin notas"}</p>
          </section>

          <section>
            <h3 className="mb-3 flex items-center gap-2 font-semibold">
              <Icon name="history" size={18} className="text-brand" /> Historial del pedido
            </h3>
            <ol className="relative space-y-3 border-l-2 border-border pl-5 text-sm">
              {order.history.map((entry, index) => (
                <li key={index} className="relative">
                  <span className={`absolute -left-[1.6rem] top-1 size-3 rounded-full ${index === order.history.length - 1 ? "bg-brand" : "bg-surface-3"}`} />
                  <span className="tabular text-muted">{formatWhen(entry.createdAt)}</span>{" "}
                  <span className="font-medium">{entry.fromStatus === null ? "Pedido creado" : STATUS_LABELS[entry.toStatus]}</span>
                  <span className="block text-xs text-subtle">
                    {historyActorLabel(entry)} · {ORIGIN_LABELS[entry.origin]}
                    {entry.reason && ` · ${entry.reason}`}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}

      {modal === "payment" && order && (
        <PaymentModal
          order={order}
          paymentMethods={paymentMethods}
          onClose={() => setModal(null)}
          onSaved={async (message) => {
            setModal(null);
            await load();
            await onChanged(message);
          }}
        />
      )}
      {modal === "cancel" && order && (
        <CancelModal
          order={order}
          onClose={() => setModal(null)}
          onDone={async (ok, message) => {
            setModal(null);
            await load();
            if (ok) await onChanged(message);
            else onError(message);
          }}
        />
      )}
    </Drawer>
  );
}
