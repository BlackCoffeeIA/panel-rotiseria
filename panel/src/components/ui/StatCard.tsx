import { Icon, type IconName } from "@/components/ui/Icon";

const TONES = {
  neutral: "bg-surface-2 text-fg",
  green: "bg-success/15 text-success",
  orange: "bg-warning/15 text-warning",
  violet: "bg-accent-violet/15 text-accent-violet",
  pink: "bg-brand-soft text-brand",
  blue: "bg-status-delivery/15 text-status-delivery",
} as const;

/**
 * Tarjeta de KPI. Solo muestra valores reales calculados en el servidor. En el celular van de a dos, con el ícono
 * arriba; `min-w-0` deja que los textos largos se recorten en vez de ensanchar la página.
 */
export function StatCard({ icon, label, value, hint, tone = "neutral" }: { icon: IconName; label: string; value: string | number; hint?: string; tone?: keyof typeof TONES }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-2 rounded-card border border-border bg-surface p-3 sm:flex-row sm:items-center sm:gap-4 sm:p-4">
      <div className={`grid size-10 shrink-0 place-items-center rounded-xl sm:size-12 ${TONES[tone]}`}>
        <Icon name={icon} size={24} />
      </div>
      <div className="min-w-0 max-w-full">
        <div className="truncate text-xs text-muted sm:text-sm">{label}</div>
        <div className="tabular text-2xl font-bold leading-tight">{value}</div>
        {/* Siempre ocupa su renglón: así los números de todas las tarjetas quedan a la misma altura. */}
        <div className="truncate text-xs text-subtle">{hint ?? "\u00a0"}</div>
      </div>
    </div>
  );
}
