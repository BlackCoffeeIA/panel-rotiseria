"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { TextAreaField, TextField } from "@/components/ui/forms";
import { Modal } from "@/components/ui/overlays";
import { apiFetch } from "@/lib/client/api";
import { formatPhone } from "@/lib/phone";
import type { CustomerDetail } from "@/lib/repositories/customers";

/** Alta o edición de los datos de contacto de un cliente. */
export function CustomerForm({
  customer,
  initial,
  onClose,
  onSaved,
  onOpenExisting,
  onConflict,
}: {
  customer?: CustomerDetail;
  /** Valores sugeridos para un alta (p. ej. desde un chat de WhatsApp). */
  initial?: { fullName?: string; phone?: string };
  onClose: () => void;
  onSaved: (id: number) => void;
  onOpenExisting?: (id: number) => void;
  onConflict?: (message: string) => void;
}) {
  const [values, setValues] = useState({
    fullName: customer?.fullName ?? initial?.fullName ?? "",
    phone: customer ? formatPhone(customer.phoneE164) : initial?.phone ? formatPhone(initial.phone) : "",
    email: customer?.email ?? "",
    notes: customer?.notes ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [existingId, setExistingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    setMessage(null);
    setExistingId(null);
    const body = { ...values, ...(customer ? { version: customer.version } : {}) };
    const result = customer
      ? await apiFetch(`/api/customers/${customer.id}`, { method: "PUT", body })
      : await apiFetch<{ id: number }>("/api/customers", { method: "POST", body });
    setSaving(false);
    if (result.ok) return onSaved(customer ? customer.id : (result.data as { id: number }).id);
    if (result.error.code === "VERSION_CONFLICT" && onConflict) return onConflict(result.error.message);
    setErrors(result.error.details?.fields ?? {});
    setMessage(result.error.message);
    const existing = result.error.details?.existingCustomerId;
    if (typeof existing === "number" && existing !== customer?.id) setExistingId(existing);
  }

  const set = (key: keyof typeof values) => (event: { target: { value: string } }) => setValues((v) => ({ ...v, [key]: event.target.value }));

  return (
    <Modal
      title={customer ? "Editar cliente" : "Nuevo cliente"}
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
        <TextField label="Nombre y apellido" value={values.fullName} maxLength={100} autoComplete="off" error={errors.fullName} onChange={set("fullName")} />
        <TextField
          label="Teléfono (WhatsApp)"
          value={values.phone}
          maxLength={30}
          inputMode="tel"
          autoComplete="off"
          error={errors.phone}
          hint="Ej.: 11 2345-6789. Se guarda en formato internacional."
          onChange={set("phone")}
        />
        <TextField label="Email (opcional)" type="email" value={values.email} maxLength={120} autoComplete="off" error={errors.email} onChange={set("email")} />
        <TextAreaField label="Notas internas (opcional)" value={values.notes} maxLength={500} error={errors.notes} onChange={set("notes")} />
        {message && (
          <div role="alert" className="rounded-control border border-danger/40 bg-danger/10 px-3 py-2 text-sm">
            {message}
            {existingId && onOpenExisting && (
              <button type="button" className="ml-2 font-semibold text-brand underline" onClick={() => onOpenExisting(existingId)}>
                Ver cliente existente
              </button>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
