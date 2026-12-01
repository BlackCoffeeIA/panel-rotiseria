"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { NotificationBell } from "@/components/layout/NotificationBell";
import { Sidebar } from "@/components/layout/Sidebar";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { UserMenu } from "@/components/layout/UserMenu";
import { useHealth } from "@/components/layout/use-health";
import { WhatsAppIndicator } from "@/components/layout/WhatsAppIndicator";
import type { NavItem } from "@/lib/navigation";
import type { Theme } from "@/lib/theme";

/**
 * Estructura común: barra superior + contenido a todo el ancho. El menú lateral está guardado y se abre con el
 * botón "Menú" (ver el panel completo). Muestra un aviso persistente cuando se pierde la conexión con el servidor.
 */
export function AppShell({
  items,
  theme,
  user,
  logo,
  whatsAppHref,
  notifications,
  children,
}: {
  items: NavItem[];
  /** Tema con el que pintó el servidor (cookie); el interruptor lo cambia en el navegador. */
  theme: Theme;
  /** Destino del indicador de WhatsApp; null = el rol no ve el estado (KITCHEN). */
  whatsAppHref: string | null;
  /** Muestra la campanita (KITCHEN no la ve). */
  notifications: boolean;
  user: { name: string; roleLabel: string };
  logo: React.ReactNode;
  children: React.ReactNode;
}) {
  const { state: health, version } = useHealth();
  const [menuOpen, setMenuOpen] = useState(false);
  // Cierra el menú con Escape (al navegar lo cierra `onNavigate`).
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setMenuOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  return (
    <div className="flex min-h-dvh">
      {/* Menú deslizable sobre el contenido, en todos los tamaños de pantalla. */}
      {menuOpen && (
        <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Menú">
          <button type="button" className="absolute inset-0 bg-black/60" aria-label="Cerrar menú" onClick={() => setMenuOpen(false)} />
          <aside className="theme-dark relative h-full w-72 max-w-[85vw] border-r border-border shadow-2xl">
            <Sidebar items={items} logo={logo} health={health} version={version} onNavigate={() => setMenuOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-border bg-bg/90 px-4 backdrop-blur sm:px-6">
          <button
            type="button"
            className="flex h-11 items-center gap-2 rounded-control border border-border bg-surface px-3 text-sm font-semibold text-fg hover:bg-surface-2"
            onClick={() => setMenuOpen(true)}
            aria-label="Abrir menú"
            aria-expanded={menuOpen}
          >
            <Icon name="menu" size={22} />
            <span className="hidden sm:inline">Menú</span>
          </button>

          <div className="ml-auto flex items-center gap-1 sm:gap-3">
            {whatsAppHref && <WhatsAppIndicator href={whatsAppHref} />}
            <ThemeToggle initial={theme} />
            {notifications && <NotificationBell />}
            <span className="hidden h-8 w-px bg-border sm:block" aria-hidden="true" />
            <UserMenu name={user.name} roleLabel={user.roleLabel} />
          </div>
        </header>

        {health === "offline" && (
          <div
            role="alert"
            className="flex items-center gap-3 border-b border-danger/40 bg-danger/15 px-4 py-2.5 text-sm text-fg sm:px-6"
          >
            <Icon name="wifi-off" size={18} className="shrink-0 text-danger" />
            Sin conexión con el servidor. Reintentando automáticamente…
          </div>
        )}
        {health === "degraded" && (
          <div role="status" className="flex items-center gap-3 border-b border-warning/40 bg-warning/10 px-4 py-2.5 text-sm sm:px-6">
            <Icon name="alert" size={18} className="shrink-0 text-warning" />
            Algunos servicios internos no responden. El panel sigue funcionando.
          </div>
        )}

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
