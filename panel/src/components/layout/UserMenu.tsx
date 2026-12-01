"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { initials } from "@/lib/format";
import { CHANGE_PASSWORD_PATH } from "@/lib/navigation";

/** Usuario conectado: al tocarlo abre un menú con "Cambiar contraseña" y "Cerrar sesión". */
export function UserMenu({ name, roleLabel }: { name: string; roleLabel: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Se cierra al tocar afuera o con Escape.
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => ref.current?.contains(event.target as Node) || setOpen(false);
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function handleLogout() {
    setPending(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`${name}, ${roleLabel}. Abrir menú de usuario`}
        className="flex min-h-11 items-center gap-3 rounded-control px-1.5 py-1 text-left hover:bg-surface-2"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent-teal text-sm font-semibold text-white" aria-hidden="true">
          {initials(name) || "?"}
        </span>
        <span className="hidden leading-tight sm:block">
          <span className="block text-sm font-semibold">{name}</span>
          <span className="block text-xs text-muted">{roleLabel}</span>
        </span>
        <Icon name="chevron-down" size={18} className={`text-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-40 mt-2 w-56 overflow-hidden rounded-card border border-border bg-surface p-1.5 shadow-2xl">
          <div className="px-3 py-2 sm:hidden">
            <div className="text-sm font-semibold">{name}</div>
            <div className="text-xs text-muted">{roleLabel}</div>
          </div>
          <Link
            href={CHANGE_PASSWORD_PATH}
            role="menuitem"
            className="flex h-11 w-full items-center gap-3 rounded-control px-3 text-sm font-medium text-fg hover:bg-surface-2"
          >
            <Icon name="lock" size={18} className="text-muted" />
            Cambiar contraseña
          </Link>
          <button
            type="button"
            role="menuitem"
            onClick={handleLogout}
            disabled={pending}
            className="flex h-11 w-full items-center gap-3 rounded-control px-3 text-sm font-medium text-fg hover:bg-surface-2 disabled:opacity-50"
          >
            <Icon name="logout" size={18} className="text-muted" />
            {pending ? "Cerrando sesión…" : "Cerrar sesión"}
          </button>
        </div>
      )}
    </div>
  );
}
