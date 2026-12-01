"use client";

import { useState } from "react";
import { SettingsCard, toInt, useSaver, type ShowToast } from "@/components/settings/shared";
import { Button } from "@/components/ui/Button";
import { MoneyInput, TextAreaField, TextField, Toggle } from "@/components/ui/forms";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/overlays";
import { formatCents } from "@/lib/format";
import { ORDER_NOTICES, previewTemplate, templateProblem, TEMPLATE_MAX_LENGTH } from "@/lib/message-templates";
import { transferReady } from "@/lib/payments";
import type { DeliveryZone, MessageTemplate, PaymentMethod, TransferDetails } from "@/lib/repositories/settings";

type CardProps = { canEdit: boolean; showToast: ShowToast; reload: () => Promise<void> };

/** Interruptor de zonas; `version` es la de los datos del negocio (misma fila). */
type DeliveryMode = { enabled: boolean; version: number };

/** Medios de pago: por ahora efectivo y transferencia. Siempre queda al menos uno. Debajo, la cuenta para transferir. */
export function PaymentMethodsCard({ methods, transfer, version, canEdit, showToast, reload }: CardProps & { methods: PaymentMethod[]; transfer: TransferDetails; version: number }) {
  const { save, saving } = useSaver(showToast, reload);
  const transferEnabled = methods.some((m) => m.code === "TRANSFER" && m.isEnabled);
  return (
    <SettingsCard id="pagos" icon="cash" title="Métodos de pago">
      <div className="divide-y divide-border/60">
        {methods.map((method) => (
          <Toggle
            key={method.code}
            label={method.name}
            checked={method.isEnabled}
            disabled={!canEdit || saving}
            onChange={(isEnabled) =>
              void save(`/api/settings/payment-methods/${method.code}`, "PATCH", { isEnabled }, `${method.name}: ${isEnabled ? "habilitado" : "deshabilitado"}.`)
            }
          />
        ))}
      </div>
      <p className="mt-3 text-xs text-subtle">Los medios habilitados aparecen al cargar pedidos y son los únicos que ofrece la IA.</p>
      <TransferDetailsForm key={version} saved={transfer} version={version} warn={transferEnabled && !transferReady(transfer)} canEdit={canEdit} showToast={showToast} reload={reload} />
    </SettingsCard>
  );
}

/** Cuenta para transferir: la IA la manda (texto armado por el sistema) al confirmar un pedido con transferencia. */
function TransferDetailsForm({ saved, version, warn, canEdit, showToast, reload }: CardProps & { saved: TransferDetails; version: number; warn: boolean }) {
  const [draft, setDraft] = useState(saved);
  const { save, saving, errors } = useSaver(showToast, reload);
  const dirty = (Object.keys(draft) as (keyof TransferDetails)[]).some((key) => draft[key] !== saved[key]);
  const set = (key: keyof TransferDetails) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft({ ...draft, [key]: event.target.value });

  return (
    <div className="mt-5 border-t border-border/60 pt-4">
      <p className="text-sm font-medium">Datos para transferencia</p>
      <p className="mb-3 mt-1 text-xs text-subtle">
        Cuando un cliente confirma por WhatsApp un pedido con transferencia, el bot le manda estos datos. El pedido queda sin pagar hasta que registres el cobro.
      </p>
      {warn && (
        <p className="mb-3 rounded-control border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
          Transferencia está habilitada pero faltan el alias o el CBU / CVU: mientras tanto la IA no la ofrece.
        </p>
      )}
      <div className="space-y-4">
        <TextField label="Alias" value={draft.alias} onChange={set("alias")} maxLength={20} disabled={!canEdit} error={errors.alias} placeholder="Ej.: rotiseria.demo" />
        <TextField label="CBU / CVU (opcional si hay alias)" inputMode="numeric" value={draft.cbu} onChange={set("cbu")} maxLength={40} disabled={!canEdit} error={errors.cbu} placeholder="22 números" />
        <TextField label="Titular de la cuenta" value={draft.holder} onChange={set("holder")} maxLength={80} disabled={!canEdit} error={errors.holder} />
        <TextField label="Banco o billetera (opcional)" value={draft.bank} onChange={set("bank")} maxLength={60} disabled={!canEdit} error={errors.bank} placeholder="Ej.: Mercado Pago, Banco Nación" />
        <TextAreaField label="Nota para el cliente (opcional)" value={draft.note} onChange={set("note")} maxLength={200} disabled={!canEdit} error={errors.note} placeholder="Ej.: Mandanos el comprobante por acá 🙏" />
        {canEdit && (
          <div className="flex justify-end">
            <Button variant="primary" disabled={!dirty || saving} onClick={() => void save("/api/settings/transfer", "PUT", { ...draft, version }, "Datos para transferencia guardados.")}>
              {saving ? "Guardando…" : "Guardar datos"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function ZoneDialog({ zone, onClose, showToast, reload }: { zone: DeliveryZone | null; onClose: () => void; showToast: ShowToast; reload: () => Promise<void> }) {
  const [name, setName] = useState(zone?.name ?? "");
  const [feeCents, setFeeCents] = useState<number | null>(zone?.feeCents ?? null);
  const [minutes, setMinutes] = useState(zone ? String(zone.estimatedMinutes) : "30");
  const [isActive, setIsActive] = useState(zone?.isActive ?? true);
  const { save, saving, errors, setErrors } = useSaver(showToast, reload);

  async function submit() {
    if (feeCents === null) return setErrors({ feeCents: "Escribí el costo de envío (0 = gratis)." });
    const body = { name, feeCents, estimatedMinutes: toInt(minutes), isActive, ...(zone ? { version: zone.version } : {}) };
    const ok = zone
      ? await save(`/api/settings/zones/${zone.id}`, "PUT", body, "Zona guardada.")
      : await save("/api/settings/zones", "POST", body, "Zona creada.");
    if (ok) onClose();
  }

  return (
    <Modal
      title={zone ? "Editar zona" : "Nueva zona"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={() => void submit()} disabled={saving}>
            {saving ? "Guardando…" : "Guardar"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <TextField label="Nombre" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} error={errors.name} autoFocus />
        <div>
          <p className="mb-1.5 text-sm font-medium">Costo de envío</p>
          <MoneyInput valueCents={feeCents} onChange={setFeeCents} ariaLabel="Costo de envío" invalid={Boolean(errors.feeCents)} />
          {errors.feeCents && <p className="mt-1 text-xs text-danger">{errors.feeCents}</p>}
        </div>
        <TextField label="Tiempo estimado (minutos)" inputMode="numeric" value={minutes} onChange={(event) => setMinutes(event.target.value)} error={errors.estimatedMinutes} />
        <Toggle label="Zona activa" description="Las zonas inactivas no se ofrecen en pedidos nuevos." checked={isActive} onChange={setIsActive} />
      </div>
    </Modal>
  );
}

/** Interruptor general de zonas. Apagado: el delivery no pide zona y el envío es sin cargo. */
function DeliveryModeControls({ mode, canEdit, showToast, reload }: CardProps & { mode: DeliveryMode }) {
  const { save, saving } = useSaver(showToast, reload);
  return (
    <div className="mb-4 rounded-control border border-border bg-surface-2 p-3">
      <Toggle
        label="Usar zonas de delivery"
        description={
          mode.enabled
            ? "El costo de envío sale de la zona que se elige en cada pedido."
            : "Apagado: los pedidos con delivery no piden zona y el envío es sin cargo (solo se cobran los productos)."
        }
        checked={mode.enabled}
        disabled={!canEdit || saving}
        onChange={(enabled) =>
          void save(
            "/api/settings/delivery-mode",
            "PUT",
            { deliveryZonesEnabled: enabled, version: mode.version },
            enabled ? "Zonas de delivery activadas." : "Zonas de delivery desactivadas: envío sin cargo.",
          )
        }
      />
    </div>
  );
}

/** Zonas de delivery. No se borran (los pedidos guardan la zona): se desactivan. */
export function ZonesCard({ zones, mode, canEdit, showToast, reload }: CardProps & { zones: DeliveryZone[]; mode: DeliveryMode }) {
  const [editing, setEditing] = useState<DeliveryZone | "new" | null>(null);
  return (
    <SettingsCard
      id="delivery"
      icon="scooter"
      title="Zonas de delivery"
      action={
        canEdit && (
          <Button variant="primary" icon="plus" onClick={() => setEditing("new")}>
            Nueva zona
          </Button>
        )
      }
    >
      <DeliveryModeControls mode={mode} canEdit={canEdit} showToast={showToast} reload={reload} />
      {!mode.enabled && <p className="mb-2 text-xs text-subtle">Las zonas quedan guardadas, pero no se usan mientras el interruptor esté apagado.</p>}
      {zones.length === 0 ? (
        <p className="text-sm text-muted">Todavía no hay zonas. Sin zonas activas no se pueden tomar pedidos con delivery.</p>
      ) : (
        <div className={`overflow-x-auto ${mode.enabled ? "" : "opacity-60"}`}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-subtle">
                <th className="pb-2 font-medium">Zona</th>
                <th className="pb-2 text-right font-medium">Costo</th>
                <th className="pb-2 text-right font-medium">Tiempo</th>
                <th className="pb-2 text-right font-medium">Estado</th>
                {canEdit && <th className="pb-2" />}
              </tr>
            </thead>
            <tbody>
              {zones.map((zone) => (
                <tr key={zone.id} className="border-t border-border/60">
                  <td className="py-1.5">{zone.name}</td>
                  <td className="tabular py-1.5 text-right">{formatCents(zone.feeCents)}</td>
                  <td className="tabular py-1.5 text-right">{zone.estimatedMinutes} min</td>
                  <td className="py-1.5 text-right">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${zone.isActive ? "bg-success/15 text-success" : "bg-surface-3 text-muted"}`}>
                      {zone.isActive ? "Activa" : "Inactiva"}
                    </span>
                  </td>
                  {canEdit && (
                    <td className="py-1.5 text-right">
                      <button
                        type="button"
                        aria-label={`Editar zona ${zone.name}`}
                        onClick={() => setEditing(zone)}
                        className="grid size-11 place-items-center rounded-control text-muted hover:bg-surface-2 hover:text-fg"
                      >
                        <Icon name="edit" size={18} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <ZoneDialog zone={editing === "new" ? null : editing} onClose={() => setEditing(null)} showToast={showToast} reload={reload} />}
    </SettingsCard>
  );
}

function NoticeEditor({ notice, businessName, canEdit, showToast, reload }: CardProps & { notice: MessageTemplate; businessName: string }) {
  const meta = ORDER_NOTICES.find((n) => n.code === notice.code)!;
  const [body, setBody] = useState(notice.body);
  const { save, saving, errors } = useSaver(showToast, reload);
  const problem = templateProblem(body);
  const persist = (isEnabled: boolean, text = notice.body) =>
    save(`/api/settings/notices/${notice.code}`, "PUT", { body: text, isEnabled, version: notice.version }, `Aviso "${meta.label}" guardado.`);

  return (
    <div className="space-y-2 py-3">
      <Toggle label={meta.label} description={meta.when} checked={notice.isEnabled} disabled={!canEdit || saving} onChange={(value) => void persist(value)} />
      <TextAreaField
        label={`Texto de "${meta.label}"`}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        maxLength={TEMPLATE_MAX_LENGTH}
        disabled={!canEdit}
        error={problem ?? errors.body}
      />
      <p className="rounded-control bg-surface-2 px-3 py-2 text-xs text-muted">
        <span className="font-semibold text-fg">Vista previa:</span> {previewTemplate(body, businessName)}
      </p>
      {canEdit && body !== notice.body && (
        <div className="flex justify-end gap-2">
          <Button onClick={() => setBody(notice.body)}>Descartar</Button>
          <Button variant="primary" disabled={saving || Boolean(problem)} onClick={() => void persist(notice.isEnabled, body)}>
            {saving ? "Guardando…" : "Guardar texto"}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Avisos automáticos de pedidos por WhatsApp: cuáles se mandan y con qué texto. */
export function NoticesCard({ notices, serverEnabled, businessName, canEdit, showToast, reload }: CardProps & { notices: MessageTemplate[]; serverEnabled: boolean; businessName: string }) {
  return (
    <SettingsCard id="avisos" icon="whatsapp" title="Avisos de WhatsApp">
      {!serverEnabled && (
        <p className="mb-2 flex items-start gap-2 rounded-control border border-warning/40 bg-warning/10 p-3 text-sm">
          <Icon name="alert" size={18} className="mt-0.5 shrink-0 text-warning" />
          Los avisos automáticos están apagados en el servidor (WHATSAPP_NOTIFICATIONS_ENABLED). Lo que elijas acá rige cuando se prendan.
        </p>
      )}
      <p className="text-sm text-muted">
        Variables: <code>{"{nombre}"}</code> (primer nombre del cliente), <code>{"{pedido}"}</code> (número) y <code>{"{negocio}"}</code>.
      </p>
      <div className="divide-y divide-border/60">
        {notices.map((notice) => (
          // key con la versión: al guardar se vuelve a montar con el texto guardado.
          <NoticeEditor key={`${notice.code}-${notice.version}`} notice={notice} businessName={businessName} canEdit={canEdit} showToast={showToast} reload={reload} />
        ))}
      </div>
    </SettingsCard>
  );
}
