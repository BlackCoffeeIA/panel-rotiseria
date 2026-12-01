"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { THEME_COOKIE, type Theme } from "@/lib/theme";

/** Interruptor sol / luna. Cambia el tema al instante y lo recuerda en este navegador por un año. */
export function ThemeToggle({ initial }: { initial: Theme }) {
  const [theme, setTheme] = useState(initial);
  const dark = theme === "dark";

  function toggle() {
    const next: Theme = dark ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Modo oscuro"
      title={dark ? "Pasar a modo claro" : "Pasar a modo oscuro"}
      onClick={toggle}
      className="flex h-11 items-center gap-2 rounded-control px-2 text-muted hover:text-fg"
    >
      <Icon name="sun" size={18} className={dark ? "" : "text-warning"} />
      <span className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${dark ? "bg-brand" : "bg-status-done"}`}>
        <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${dark ? "left-[1.375rem]" : "left-0.5"}`} />
      </span>
      <Icon name="moon" size={18} className={dark ? "text-fg" : ""} />
    </button>
  );
}
