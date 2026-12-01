import { Icon, type IconName } from "@/components/ui/Icon";

/** Estado vacío con mensaje útil. */
export function EmptyState({
  icon = "inbox",
  title,
  description,
  children,
}: {
  icon?: IconName;
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-card border border-dashed border-border bg-surface/60 px-6 py-14 text-center">
      <div className="mb-4 grid size-16 place-items-center rounded-2xl bg-surface-2 text-muted">
        <Icon name={icon} size={32} />
      </div>
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mt-1 max-w-md text-sm text-muted">{description}</p>
      {children}
    </div>
  );
}
