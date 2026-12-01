"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CustomerForm } from "@/components/customers/CustomerForm";
import { StatusBadge } from "@/components/orders/badges";
import { Button } from "@/components/ui/Button";
import { SelectField, TextAreaField, TextField, Toggle } from "@/components/ui/forms";
import { Icon } from "@/components/ui/Icon";
import { ConfirmDialog, Drawer, Modal } from "@/components/ui/overlays";
import { apiFetch } from "@/lib/client/api";
import { formatCents } from "@/lib/format";
import type { OrderStatus } from "@/lib/orders/status";
import { formatPhone } from "@/lib/phone";
import type { CustomerAddress, CustomerDetail } from "@/lib/repositories/customers";

const dateFormat = new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeZone: "America/Argentina/Buenos_Aires" });

interface AddressDraft {
  label: string;
  street: string;
  details: string;
  deliveryInstructions: string;
  zoneId: number | null;
  isDefault: boolean;
}

function AddressForm({
  customerId,
  address,
  zones,
  onClose,
  onSaved,
}: {
  customerId: number;
  address: CustomerAddress | null;
  zones: { id: number; name: string }[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [values, setValues] = useState<AddressDraft>({
    label: address?.label ?? "",
    street: address?.street ?? "",
    details: address?.details ?? "",
    deliveryInstructions: address?.deliveryInstructions ?? "",
    zoneId: address?.zoneId ?? null,
    isDefault: address?.isDefault ?? false,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    const url = address ? `/api/customers/${customerId}/addresses/${address.id}` : `/api/customers/${customerId}/addresses`;
    const result = await apiFetch(url, { method: address ? "PUT" : "POST", body: values });
    setSaving(false);
    if (result.ok) return onSaved(address ? "Dirección actualizada." : "Dirección agregada.");
    setErrors(result.error.details?.fields ?? {});
    setMessage(result.error.message);
  }

  return (
    <Modal
      title={address ? "Editar dirección" : "Nueva dirección"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={save} disabled={saving}>
            {saving ? "Guardando…" : "Guardar"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <TextField label="Dirección" value={values.street} maxLength={150} error={errors.street} placeholder="Av. Rivadavia 1250" onChange={(e) => setValues((v) => ({ ...v, street: e.target.value }))} />
        <div className="grid grid-cols-2 gap-3">
          <TextField label="Piso / depto" value={values.details} maxLength={100} error={errors.details} onChange={(e) => setValues((v) => ({ ...v, details: e.target.value }))} />
          <TextField label="Etiqueta" value={values.label} maxLength={40} placeholder="Casa, trabajo…" error={errors.label} onChange={(e) => setValues((v) => ({ ...v, label: e.target.value }))} />
        </div>
        <TextAreaField
          label="Indicaciones de entrega"
          value={values.deliveryInstructions}
          maxLength={300}
          placeholder="Timbre al lado del portón…"
          error={errors.deliveryInstructions}
          onChange={(e) => setValues((v) => ({ ...v, deliveryInstructions: e.target.value }))}
        />
        <SelectField label="Zona de delivery" value={values.zoneId ?? ""} error={errors.zoneId} onChange={(e) => setValues((v) => ({ ...v, zoneId: Number(e.target.value) || null }))}>
          <option value="">Sin zona asignada</option>
          {zones.map((zone) => (
            <option key={zone.id} value={zone.id}>
              {zone.name}
            </option>
          ))}
        </SelectField>
        <Toggle label="Dirección principal" checked={values.isDefault} onChange={(isDefault) => setValues((v) => ({ ...v, isDefault }))} />
        {message && (
          <p role="alert" className="rounded-control border border-danger/40 bg-danger/10 px-3 py-2 text-sm">
            {message}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** Ficha lateral del cliente: contacto, chat, direcciones, pedidos y estadísticas. */
export function CustomerPanel({
  customerId,
  zones,
  canWrite,
  onClose,
  onChanged,
  onError,
}: {
  customerId: number;
  zones: { id: number; name: string }[];
  canWrite: boolean;
  onClose: () => void;
  onChanged: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [customer, setCustomer] = useState<CustomerDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [addressForm, setAddressForm] = useState<{ address: CustomerAddress | null } | null>(null);
  const [deleting, setDeleting] = useState<CustomerAddress | null>(null);
  const [orders, setOrders] = useState<{ id: number; number: number; status: OrderStatus; totalCents: number; createdAt: string }[] | null>(null);

  async function load() {
    const [result, ordersResult] = await Promise.all([
      apiFetch<CustomerDetail>(`/api/customers/${customerId}`),
      apiFetch<{ items: { id: number; number: number; status: OrderStatus; totalCents: number; createdAt: string }[] }>(`/api/customers/${customerId}/orders`),
    ]);
    if (!result.ok) return setLoadError(result.error.message);
    setCustomer(result.data);
    setOrders(ordersResult.ok ? ordersResult.data.items : []);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial del detalle
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerId]);

  async function confirmDelete() {
    if (!deleting) return;
    const result = await apiFetch(`/api/customers/${customerId}/addresses/${deleting.id}`, { method: "DELETE" });
    setDeleting(null);
    if (!result.ok) return onError(result.error.message);
    await load();
    onChanged("Dirección eliminada.");
  }

  return (
    <Drawer title={customer?.fullName ?? "Cliente"} onClose={onClose}>
      {loadError ? (
        <p role="alert" className="rounded-control border border-danger/40 bg-danger/10 p-3 text-sm">
          {loadError}
        </p>
      ) : !customer ? (
        <div className="space-y-3" aria-busy="true">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="h-11 animate-pulse rounded-control bg-surface-2" />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2">
            {customer.conversationId !== null && (
              <Link
                href={`/chats?c=${customer.conversationId}`}
                className="inline-flex h-11 items-center gap-2 rounded-control bg-success/20 px-4 text-sm font-semibold text-success hover:bg-success/30"
              >
                <Icon name="whatsapp" size={18} /> Abrir chat
              </Link>
            )}
            {canWrite && (
              <Button icon="edit" onClick={() => setEditing(true)}>
                Editar
              </Button>
            )}
          </div>

          <section>
            <h3 className="mb-3 font-semibold">Información de contacto</h3>
            <ul className="space-y-2.5 text-sm">
              <li className="flex items-center gap-3">
                <Icon name="phone" size={18} className="text-brand" />
                <span className="tabular">{formatPhone(customer.phoneE164)}</span>
                <span className="text-xs text-subtle">{customer.phoneE164}</span>
              </li>
              <li className="flex items-center gap-3">
                <Icon name="mail" size={18} className="text-brand" />
                {customer.email ?? <span className="text-subtle">Sin email</span>}
              </li>
              <li className="flex items-center gap-3">
                <Icon name="calendar" size={18} className="text-brand" />
                Cliente desde {dateFormat.format(new Date(customer.createdAt))}
              </li>
            </ul>
            {customer.notes && <p className="mt-3 rounded-control bg-surface-2 p-3 text-sm text-muted">{customer.notes}</p>}
          </section>

          <section>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-semibold">Direcciones</h3>
              {canWrite && (
                <Button variant="primary" icon="plus" onClick={() => setAddressForm({ address: null })}>
                  Agregar
                </Button>
              )}
            </div>
            {customer.addresses.length === 0 ? (
              <p className="text-sm text-subtle">Sin direcciones cargadas.</p>
            ) : (
              <ul className="space-y-2">
                {customer.addresses.map((address) => (
                  <li key={address.id} className="rounded-control border border-border bg-surface-2/50 p-3 text-sm">
                    <div className="flex items-start gap-3">
                      <Icon name="map-pin" size={18} className="mt-0.5 shrink-0 text-brand" />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">
                          {address.street}
                          {address.details && `, ${address.details}`}
                        </div>
                        <div className="mt-0.5 flex flex-wrap gap-1.5 text-xs">
                          {address.isDefault && <span className="rounded bg-brand-soft px-1.5 py-0.5 text-brand">Principal</span>}
                          {address.label && <span className="rounded bg-surface-3 px-1.5 py-0.5 text-muted">{address.label}</span>}
                          {address.zoneName && <span className="rounded bg-status-delivery/15 px-1.5 py-0.5 text-status-delivery">{address.zoneName}</span>}
                        </div>
                        {address.deliveryInstructions && <p className="mt-1 text-xs text-muted">{address.deliveryInstructions}</p>}
                      </div>
                      {canWrite && (
                        <div className="flex shrink-0">
                          <button type="button" className="grid size-11 place-items-center rounded-control text-muted hover:bg-surface-3" aria-label="Editar dirección" onClick={() => setAddressForm({ address })}>
                            <Icon name="edit" size={18} />
                          </button>
                          <button type="button" className="grid size-11 place-items-center rounded-control text-danger hover:bg-danger/10" aria-label="Eliminar dirección" onClick={() => setDeleting(address)}>
                            <Icon name="trash" size={18} />
                          </button>
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h3 className="mb-3 font-semibold">Estadísticas</h3>
            <dl className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-control bg-surface-2 p-3">
                <dt className="text-xs text-muted">Pedidos</dt>
                <dd className="tabular text-xl font-bold">{customer.ordersCount}</dd>
              </div>
              <div className="rounded-control bg-surface-2 p-3">
                <dt className="text-xs text-muted">Total gastado</dt>
                <dd className="tabular text-xl font-bold">{formatCents(customer.totalSpentCents)}</dd>
              </div>
              <div className="rounded-control bg-surface-2 p-3">
                <dt className="text-xs text-muted">Último pedido</dt>
                <dd className="tabular text-base font-bold">{customer.lastOrderAt ? dateFormat.format(new Date(customer.lastOrderAt)) : "—"}</dd>
              </div>
            </dl>
            <p className="mt-2 text-xs text-subtle">Pedidos sin contar cancelados. Total gastado: solo pedidos entregados o retirados.</p>
          </section>

          <section>
            <h3 className="mb-3 font-semibold">Últimos pedidos</h3>
            {orders === null ? (
              <div className="h-11 animate-pulse rounded-control bg-surface-2" />
            ) : orders.length === 0 ? (
              <p className="text-sm text-subtle">Todavía no hizo pedidos.</p>
            ) : (
              <ul className="divide-y divide-border/60 rounded-control border border-border">
                {orders.slice(0, 10).map((order) => (
                  <li key={order.id}>
                    <Link href={`/pedidos?pedido=${order.id}`} className="flex min-h-11 items-center gap-3 px-3 py-2 text-sm hover:bg-surface-2">
                      <span className="tabular font-semibold">#{order.number}</span>
                      <span className="tabular text-muted">{dateFormat.format(new Date(order.createdAt))}</span>
                      <StatusBadge status={order.status} />
                      <span className="tabular ml-auto font-medium">{formatCents(order.totalCents)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {editing && customer && (
        <CustomerForm
          customer={customer}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            await load();
            onChanged("Cliente actualizado.");
          }}
          onConflict={async (message) => {
            setEditing(false);
            await load();
            onError(message);
          }}
        />
      )}
      {addressForm && customer && (
        <AddressForm
          customerId={customer.id}
          address={addressForm.address}
          zones={zones}
          onClose={() => setAddressForm(null)}
          onSaved={async (message) => {
            setAddressForm(null);
            await load();
            onChanged(message);
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Eliminar dirección"
          message={`¿Eliminar “${deleting.street}”? Esta acción no se puede deshacer.`}
          confirmLabel="Eliminar"
          onConfirm={confirmDelete}
          onCancel={() => setDeleting(null)}
        />
      )}
    </Drawer>
  );
}
