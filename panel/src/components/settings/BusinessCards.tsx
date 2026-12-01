"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { SettingsCard, toInt, useSaver, type ShowToast } from "@/components/settings/shared";
import { Button } from "@/components/ui/Button";
import { inputClass, MoneyInput, TextAreaField, TextField, Toggle } from "@/components/ui/forms";
import { logoUrlFor } from "@/lib/brand";
import { apiFetch } from "@/lib/client/api";
import type { BusinessSettings, BusinessSettingsInput } from "@/lib/repositories/settings";

/** Lo que se manda al guardar: los datos guardados + los cambios de la tarjeta (la fila es una sola). */
function payload(saved: BusinessSettings, changes: Partial<BusinessSettingsInput>) {
  const { businessName, address, phone, description, minOrderCents, prepTimeMinutes, deliveryTimeMinutes, pickupEnabled, deliveryEnabled } = saved;
  return { businessName, address, phone, description, minOrderCents, prepTimeMinutes, deliveryTimeMinutes, pickupEnabled, deliveryEnabled, ...changes, version: saved.version };
}

/** Información del negocio. Se remonta (key = versión) cuando cambian los datos guardados. */
export function BusinessInfoCard({ saved, canEdit, showToast, reload }: { saved: BusinessSettings; canEdit: boolean; showToast: ShowToast; reload: () => Promise<void> }) {
  const [draft, setDraft] = useState({ businessName: saved.businessName, address: saved.address, phone: saved.phone, description: saved.description });
  const { save, saving, errors } = useSaver(showToast, reload);
  const dirty = (Object.keys(draft) as (keyof typeof draft)[]).some((key) => draft[key] !== saved[key]);
  const set = (key: keyof typeof draft) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft({ ...draft, [key]: event.target.value });

  return (
    <SettingsCard
      id="general"
      icon="store"
      title="Información del negocio"
      action={
        canEdit && (
          <Button variant="primary" disabled={!dirty || saving} onClick={() => void save("/api/settings/business", "PUT", payload(saved, draft), "Datos del negocio guardados.")}>
            {saving ? "Guardando…" : "Guardar cambios"}
          </Button>
        )
      }
    >
      <div className="space-y-4">
        <TextField label="Nombre del negocio" value={draft.businessName} onChange={set("businessName")} maxLength={120} disabled={!canEdit} error={errors.businessName} hint="Se ve en el panel y el inicio de sesión; lo usan la IA al saludar y los avisos de WhatsApp ({negocio})." />
        <TextField label="Dirección" value={draft.address} onChange={set("address")} maxLength={200} disabled={!canEdit} error={errors.address} />
        <TextField label="Teléfono (opcional)" value={draft.phone} onChange={set("phone")} maxLength={40} disabled={!canEdit} error={errors.phone} placeholder="Ej.: 11 5120-6304" />
        <TextAreaField label="Descripción" value={draft.description} onChange={set("description")} maxLength={500} disabled={!canEdit} error={errors.description} />
        <LogoField logoFile={saved.logoFile} name={saved.businessName} canEdit={canEdit} showToast={showToast} reload={reload} />
      </div>
    </SettingsCard>
  );
}

/** Logo del negocio: se ve en el login, el menú y la pestaña del navegador. Sin logo propio se usa el genérico. */
function LogoField({ logoFile, name, canEdit, showToast, reload }: { logoFile: string | null; name: string; canEdit: boolean; showToast: ShowToast; reload: () => Promise<void> }) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function send(init: { method: string; form?: FormData }, success: string) {
    setBusy(true);
    const result = await apiFetch("/api/settings/logo", init);
    setBusy(false);
    if (fileInput.current) fileInput.current.value = "";
    if (!result.ok) return showToast(result.error.message, "error");
    showToast(success);
    await reload();
    router.refresh(); // el logo del menú lateral lo arma el servidor
  }

  function upload(file: File) {
    const form = new FormData();
    form.append("image", file);
    void send({ method: "POST", form }, "Logo actualizado.");
  }

  return (
    <div>
      <span className="text-sm font-medium">Logo</span>
      <div className="mt-1.5 flex items-center gap-4">
        <div className="relative size-24 shrink-0 overflow-hidden rounded-xl border border-border bg-surface-2">
          <Image src={logoUrlFor(logoFile)} alt={name ? `Logo de ${name}` : "Logo genérico"} fill sizes="96px" unoptimized className="object-contain" />
        </div>
        <div className="space-y-2 text-sm">
          {canEdit && (
            <>
              <input
                ref={fileInput}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(event) => event.target.files?.[0] && upload(event.target.files[0])}
              />
              <div className="flex flex-wrap gap-2">
                <Button icon="image" onClick={() => fileInput.current?.click()} disabled={busy}>
                  {busy ? "Guardando…" : logoFile ? "Cambiar logo" : "Subir logo"}
                </Button>
                {logoFile && (
                  <Button variant="ghost" icon="trash" onClick={() => void send({ method: "DELETE" }, "Se volvió al logo genérico.")} disabled={busy}>
                    Quitar
                  </Button>
                )}
              </div>
            </>
          )}
          <p className="text-xs text-subtle">
            {logoFile ? "Se ve en el inicio de sesión, el menú y la pestaña del navegador." : "Ahora se ve el logo genérico."} JPG, PNG o WebP
            · máximo 2 MB · ideal cuadrado.
          </p>
        </div>
      </div>
    </div>
  );
}

/** Reglas de pedidos: mínimo, tiempos estimados y tipos de entrega habilitados. */
export function OrderRulesCard({ saved, canEdit, showToast, reload }: { saved: BusinessSettings; canEdit: boolean; showToast: ShowToast; reload: () => Promise<void> }) {
  const [minOrderCents, setMinOrderCents] = useState<number | null>(saved.minOrderCents);
  const [prep, setPrep] = useState(String(saved.prepTimeMinutes));
  const [delivery, setDelivery] = useState(String(saved.deliveryTimeMinutes));
  const [pickupEnabled, setPickupEnabled] = useState(saved.pickupEnabled);
  const [deliveryEnabled, setDeliveryEnabled] = useState(saved.deliveryEnabled);
  const { save, saving, errors, setErrors } = useSaver(showToast, reload);
  const dirty =
    minOrderCents !== saved.minOrderCents ||
    toInt(prep) !== saved.prepTimeMinutes ||
    toInt(delivery) !== saved.deliveryTimeMinutes ||
    pickupEnabled !== saved.pickupEnabled ||
    deliveryEnabled !== saved.deliveryEnabled;

  function submit() {
    if (minOrderCents === null) return setErrors({ minOrderCents: "Escribí un importe (0 = sin mínimo)." });
    void save(
      "/api/settings/business",
      "PUT",
      payload(saved, { minOrderCents, prepTimeMinutes: toInt(prep), deliveryTimeMinutes: toInt(delivery), pickupEnabled, deliveryEnabled }),
      "Configuración de pedidos guardada.",
    );
  }

  const minutesField = (label: string, value: string, onChange: (text: string) => void, error?: string) => (
    <div className="flex items-start justify-between gap-4">
      <span className="pt-3 text-sm">{label}</span>
      <div className="w-32">
        <input
          className={`${inputClass} tabular ${error ? "border-danger" : ""}`}
          inputMode="numeric"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={!canEdit}
          aria-label={label}
          aria-invalid={Boolean(error)}
        />
        {error && <p className="mt-1 text-xs text-danger">{error}</p>}
      </div>
    </div>
  );

  return (
    <SettingsCard
      id="pedidos"
      icon="orders"
      title="Configuración de pedidos"
      action={
        canEdit && (
          <Button variant="primary" disabled={!dirty || saving} onClick={submit}>
            {saving ? "Guardando…" : "Guardar cambios"}
          </Button>
        )
      }
    >
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-4">
          <span className="pt-3 text-sm">Pedido mínimo</span>
          <div className="w-32">
            <MoneyInput valueCents={minOrderCents} onChange={setMinOrderCents} disabled={!canEdit} ariaLabel="Pedido mínimo" invalid={Boolean(errors.minOrderCents)} />
            {errors.minOrderCents && <p className="mt-1 text-xs text-danger">{errors.minOrderCents}</p>}
          </div>
        </div>
        {minutesField("Preparación estimada (min)", prep, setPrep, errors.prepTimeMinutes)}
        {minutesField("Delivery estimado (min)", delivery, setDelivery, errors.deliveryTimeMinutes)}
        <Toggle label="Permitir pedidos para retirar" checked={pickupEnabled} onChange={setPickupEnabled} disabled={!canEdit} />
        <Toggle label="Permitir pedidos con delivery" checked={deliveryEnabled} onChange={setDeliveryEnabled} disabled={!canEdit} />
        {errors.deliveryEnabled && <p className="text-xs text-danger">{errors.deliveryEnabled}</p>}
        <p className="text-xs text-subtle">Rige para los pedidos del panel y para la IA de WhatsApp (puede tardar hasta 30 segundos en tomar el cambio).</p>
      </div>
    </SettingsCard>
  );
}
