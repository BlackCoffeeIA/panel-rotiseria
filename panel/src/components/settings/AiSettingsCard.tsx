"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { TextField, Toggle } from "@/components/ui/forms";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/overlays";
import { apiFetch } from "@/lib/client/api";
import { usePolling } from "@/lib/client/use-polling";
import type { AiSettings } from "@/lib/repositories/ai";

const usd = new Intl.NumberFormat("es-AR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usdSmall = new Intl.NumberFormat("es-AR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
/** Montos chicos (menos de un centavo de dólar) con más decimales, para que el gasto no figure como 0. */
const formatUsd = (micros: number) => (micros > 0 && micros < 10_000 ? usdSmall : usd).format(micros / 1_000_000).replace(/\s/g, " ");

/** "1,50" o "1.5" → millonésimas de dólar; null si no es un importe válido. */
function parseUsd(text: string): number | null {
  const normalized = text.trim().replace(",", ".");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(normalized)) return null;
  return Math.round(Number(normalized) * 1_000_000);
}

/**
 * Configuración → Inteligencia artificial. Todos los que ven Configuración ven el estado y el gasto;
 * solo ADMIN prende/apaga la IA y cambia el límite (también se valida en el servidor).
 */
export function AiSettingsCard({ canConfigure }: { canConfigure: boolean }) {
  const settings = usePolling<AiSettings>("/api/ai/settings", 10_000);
  const { toastNode, showToast } = useToast();
  // null = sin editar: se muestra el límite guardado.
  const [budgetDraft, setBudgetDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const s = settings.data;
  const budget = budgetDraft ?? (s ? (s.dailyBudgetMicros / 1_000_000).toFixed(2).replace(".", ",") : "");

  async function save(enabled: boolean, budgetText = budget) {
    const dailyBudgetMicros = parseUsd(budgetText);
    if (dailyBudgetMicros === null) return showToast("Escribí un límite en dólares, por ejemplo 1,50.", "error");
    setSaving(true);
    const result = await apiFetch<AiSettings>("/api/ai/settings", { method: "PUT", body: { enabled, dailyBudgetMicros } });
    setSaving(false);
    if (!result.ok) return showToast(result.error.message, "error");
    setBudgetDraft(null);
    showToast(enabled ? "IA activada. Responde solo en los chats que estén en modo IA." : "IA apagada. Ningún chat recibe respuestas automáticas.");
    await settings.refresh();
  }

  const spentRatio = s && s.dailyBudgetMicros > 0 ? Math.min(1, s.today.costMicros / s.dailyBudgetMicros) : 0;
  const reachedLimit = Boolean(s && s.today.costMicros >= s.dailyBudgetMicros);
  const active = Boolean(s?.enabled && s.bot.ready);

  return (
    <section id="ia" className="@container mb-6 scroll-mt-24 rounded-card border border-border bg-surface p-5">
      <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold">
        <Icon name="sparkles" size={20} className="text-brand" /> Inteligencia artificial
      </h2>
      <p className="mb-4 text-sm text-muted">
        La IA responde por WhatsApp solo en los chats que pongas en <strong>modo IA</strong>. Usa precios reales del sistema, arma pedidos que el
        cliente confirma y que después confirmás vos, y pasa el chat a una persona ante cualquier duda.
      </p>
      {!s ? (
        <div className="h-24 animate-pulse rounded-control bg-surface-2" />
      ) : (
        // Dos columnas solo si la tarjeta es ancha (va al lado de otras en Configuración).
        <div className="grid gap-6 @3xl:grid-cols-2">
          <div className="space-y-3 text-sm">
            <div className="flex items-center gap-2 text-base font-semibold">
              <span className={`size-2.5 rounded-full ${active ? "bg-success" : s.bot.ready ? "bg-warning" : "bg-subtle"}`} />
              {active ? "IA activa" : s.enabled ? "IA activada, pero el bot no está listo" : "IA apagada"}
            </div>
            {s.bot.ready ? (
              <p className="text-muted">
                Modelo: <span className="font-medium text-fg">{s.bot.model}</span>
              </p>
            ) : (
              <p className="rounded-control border border-border bg-surface-2 p-3 text-xs text-muted">
                El bot todavía no puede usar la IA{s.bot.issue ? `: ${s.bot.issue}` : "."} Se configura en el archivo <code>.env</code> del servidor y se
                reinicia el bot.
              </p>
            )}
            {canConfigure ? (
              <Toggle
                label="Activar la IA"
                description={s.bot.ready ? "Interruptor general: apagado, ningún chat recibe respuestas automáticas." : "Disponible cuando el bot tenga la IA lista."}
                checked={s.enabled}
                disabled={saving || (!s.enabled && !s.bot.ready)}
                onChange={(value) => void save(value)}
              />
            ) : (
              <p className="text-xs text-subtle">Solo el administrador puede activar la IA y cambiar el límite de gasto.</p>
            )}
          </div>

          <div className="space-y-3 text-sm">
            <div>
              <div className="mb-1 flex justify-between gap-2">
                <span className="text-muted">Gasto estimado de hoy</span>
                <span className={`tabular font-semibold ${reachedLimit ? "text-danger" : ""}`}>
                  {formatUsd(s.today.costMicros)} de {formatUsd(s.dailyBudgetMicros)}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(spentRatio * 100)}>
                <div className={`h-full ${reachedLimit ? "bg-danger" : "bg-brand"}`} style={{ width: `${spentRatio * 100}%` }} />
              </div>
              {reachedLimit && <p className="mt-1 text-xs text-danger">Se alcanzó el límite: hasta mañana los chats en modo IA pasan a una persona.</p>}
            </div>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                ["Respuestas", s.today.replies],
                ["Derivaciones", s.today.handoffs],
                ["Audios", s.today.transcriptions],
                ["Errores", s.today.errors],
              ].map(([label, value]) => (
                <div key={label} className="rounded-control bg-surface-2 p-2">
                  <dt className="text-xs text-muted">{label}</dt>
                  <dd className="tabular text-lg font-bold">{value}</dd>
                </div>
              ))}
            </dl>
            {canConfigure && (
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <TextField label="Límite diario (US$)" inputMode="decimal" value={budget} onChange={(event) => setBudgetDraft(event.target.value)} hint="Estimado con los precios del modelo. Hasta US$ 100." />
                </div>
                <Button onClick={() => void save(s.enabled)} disabled={saving} className="mb-6">
                  Guardar
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
      {toastNode}
    </section>
  );
}
