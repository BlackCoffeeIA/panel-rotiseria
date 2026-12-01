"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "@/components/ui/Icon";
import type { NavItem } from "@/lib/navigation";
import type { HealthState } from "@/components/layout/use-health";

const STATUS_LABEL: Record<HealthState, string> = {
  checking: "Verificando…",
  online: "Sistema online",
  degraded: "Sistema con fallas",
  offline: "Sin conexión",
};

const STATUS_DOT: Record<HealthState, string> = {
  checking: "bg-subtle",
  online: "bg-success",
  degraded: "bg-warning",
  offline: "bg-danger",
};

/** Menú lateral. Se abre como panel deslizable desde el botón "Menú" de la barra superior. */
export function Sidebar({
  items,
  logo,
  health,
  version,
  onNavigate,
}: {
  items: NavItem[];
  logo: React.ReactNode;
  health: HealthState;
  version: string | null;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();

  return (
    <nav aria-label="Secciones" className="flex h-full flex-col bg-sidebar px-3 py-5">
      <div className="mb-6 flex justify-center">{logo}</div>

      <ul className="flex flex-1 flex-col gap-1.5">
        {items.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                title={item.label}
                className={[
                  "flex min-h-12 items-center gap-3 rounded-control px-3 text-[15px] font-medium transition-colors",
                  active
                    ? "bg-brand text-white shadow-lg shadow-brand/25"
                    : "text-muted hover:bg-surface-2 hover:text-fg",
                ].join(" ")}
              >
                <Icon name={item.icon} size={22} className="shrink-0" />
                <span>{item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>

      <div
        className="mt-4 flex items-center gap-2 border-t border-border px-2 pt-4 text-sm"
        role="status"
        aria-live="polite"
        title={STATUS_LABEL[health]}
      >
        <span className={`size-2.5 shrink-0 rounded-full ${STATUS_DOT[health]}`} />
        <span>
          <span className="block text-fg">{STATUS_LABEL[health]}</span>
          {version && <span className="block text-xs text-subtle">v{version}</span>}
        </span>
      </div>
    </nav>
  );
}
