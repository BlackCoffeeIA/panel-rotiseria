import { Icon, type IconName } from "@/components/ui/Icon";

// Piezas de la pantalla de Reportes sin interacción (se renderizan en el servidor).

const TILE_TONES = {
  blue: "bg-report/15 text-report",
  teal: "bg-report-2/15 text-report-2",
  indigo: "bg-report-3/15 text-report-3",
  slate: "bg-report-4/15 text-report-4",
} as const;

/** Indicador con variación contra el período anterior (calculada; null = sin datos para comparar). */
export function KpiTile({ icon, label, value, change, tone }: { icon: IconName; label: string; value: string; change: number | null; tone: keyof typeof TILE_TONES }) {
  return (
    // En el celular van de a dos, con el ícono arriba (como StatCard).
    <div className="flex min-w-0 flex-col items-start gap-2 rounded-card border border-border bg-surface p-3 sm:flex-row sm:items-center sm:gap-4 sm:p-4">
      <div className={`grid size-10 shrink-0 place-items-center rounded-xl sm:size-12 ${TILE_TONES[tone]}`}>
        <Icon name={icon} size={24} />
      </div>
      <div className="min-w-0 max-w-full">
        <div className="truncate text-xs text-muted sm:text-sm">{label}</div>
        <div className="text-xl font-bold leading-tight sm:text-2xl">{value}</div>
        {change === null ? (
          <div className="text-xs text-subtle">sin datos del período anterior</div>
        ) : (
          <div className="flex items-center gap-1 text-xs">
            <span className={`inline-flex items-center gap-0.5 font-semibold ${change > 0 ? "text-success" : change < 0 ? "text-danger" : "text-muted"}`}>
              {change !== 0 && <Icon name="arrow-right" size={14} className={change > 0 ? "-rotate-90" : "rotate-90"} />}
              {change > 0 ? "+" : ""}
              {change} %
            </span>
            <span className="text-subtle">vs. período anterior</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function Card({ icon, title, subtitle, children, className = "" }: { icon: IconName; title: string; subtitle?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 rounded-card border border-border bg-surface p-4 ${className}`}>
      <header className="mb-3">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Icon name={icon} size={18} className="text-report" />
          {title}
        </h2>
        {subtitle && <p className="mt-0.5 text-xs text-subtle">{subtitle}</p>}
      </header>
      {children}
    </section>
  );
}

/** Ranking con barras horizontales de un solo color (magnitud): nombre y valor en texto, la barra muestra la proporción. */
export function BarList({ rows, ranked = false }: { rows: { key: string | number; label: string; detail?: string; value: string; percent: number; barPercent: number }[]; ranked?: boolean }) {
  return (
    <ol className="space-y-3">
      {rows.map((row, index) => (
        <li key={row.key} className="flex items-center gap-3">
          {ranked && <span className="tabular grid size-7 shrink-0 place-items-center rounded-full bg-surface-2 text-xs font-semibold text-muted">{index + 1}</span>}
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate font-medium" title={row.label}>
                {row.label}
                {row.detail && <span className="ml-1.5 text-xs font-normal text-subtle">{row.detail}</span>}
              </span>
              <span className="tabular shrink-0 text-muted">
                {row.value} <span className="text-subtle">· {row.percent} %</span>
              </span>
            </div>
            <div className="mt-1.5 h-2 rounded-full bg-surface-2">
              <div className="h-2 rounded-full bg-report" style={{ width: `${Math.max(row.barPercent, 1)}%` }} />
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function SummaryRow({ icon, iconClass, label, value, detail }: { icon: IconName; iconClass: string; label: string; value: string; detail?: string }) {
  return (
    <li className="flex items-center gap-3 border-b border-border/60 py-3 last:border-0">
      <Icon name={icon} size={18} className={`shrink-0 ${iconClass}`} />
      <span className="flex-1 text-sm">{label}</span>
      <span className="tabular text-sm font-semibold">{value}</span>
      <span className="tabular w-12 text-right text-sm text-muted">{detail ?? ""}</span>
    </li>
  );
}
