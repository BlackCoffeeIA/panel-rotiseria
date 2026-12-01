"use client";

import { useRouter } from "next/navigation";
import { inputClass } from "@/components/ui/forms";
import { REPORT_QUICK_RANGES, reportHref, reportQuickRange, type ReportRange } from "@/lib/reports";

const labelClass = "mb-1.5 block text-xs font-medium uppercase tracking-wide text-subtle";

/** Filtro único de la pantalla: el rango de fechas manda sobre todos los indicadores y gráficos. */
export function ReportFilters({ range, comparison }: { range: ReportRange; comparison: string }) {
  const router = useRouter();
  const go = (next: ReportRange) => router.push(reportHref(next));
  const active = REPORT_QUICK_RANGES.find(({ kind }) => {
    const quick = reportQuickRange(kind);
    return quick.from === range.from && quick.to === range.to;
  })?.kind;

  return (
    <section className="mb-5 flex flex-wrap items-end gap-3 rounded-card border border-border bg-surface p-4">
      <div>
        <span className={labelClass}>Período</span>
        <div className="flex flex-wrap gap-2">
          {REPORT_QUICK_RANGES.map(({ kind, label }) => (
            <button
              key={kind}
              type="button"
              aria-pressed={active === kind}
              onClick={() => go(reportQuickRange(kind))}
              className={`h-11 rounded-control border px-3 text-sm font-semibold ${
                active === kind ? "border-brand bg-brand-soft text-brand" : "border-border bg-surface-2 text-muted hover:text-fg"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {/* Desde y Hasta van juntos: si no entran al lado del período, bajan los dos al renglón siguiente. */}
      <div className="flex w-full gap-3 sm:w-auto">
        <label className="min-w-0 flex-1 sm:flex-none">
          <span className={labelClass}>Desde</span>
          <input type="date" value={range.from} required onChange={(e) => e.target.value && go({ ...range, from: e.target.value })} className={`${inputClass} sm:w-44`} />
        </label>
        <label className="min-w-0 flex-1 sm:flex-none">
          <span className={labelClass}>Hasta</span>
          <input type="date" value={range.to} required onChange={(e) => e.target.value && go({ ...range, to: e.target.value })} className={`${inputClass} sm:w-44`} />
        </label>
      </div>
      <p className="basis-full text-xs text-subtle">
        Se comparan con {comparison}. Ventas = pedidos no cancelados (incluye envío y pedidos en curso).
      </p>
    </section>
  );
}
