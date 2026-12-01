import { Icon, type IconName } from "@/components/ui/Icon";

/** Encabezado de página: ícono + título + subtítulo + acciones. */
export function PageHeader({
  icon,
  title,
  subtitle,
  actions,
}: {
  icon: IconName;
  title: string;
  subtitle: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-4">
        <div className="grid size-14 shrink-0 place-items-center rounded-2xl bg-surface-2 text-fg">
          <Icon name={icon} size={28} />
        </div>
        <div>
          <h1 className="text-2xl font-bold leading-tight sm:text-3xl">{title}</h1>
          <p className="text-sm text-muted sm:text-base">{subtitle}</p>
        </div>
      </div>
      {actions && <div className="flex items-center gap-3">{actions}</div>}
    </header>
  );
}
