// Tema del panel (claro u oscuro). Módulo puro: lo usan el layout raíz (servidor) y el interruptor (cliente).
// Es una preferencia de cada navegador: se guarda en una cookie común (no es dato sensible) para que el servidor
// pinte la página ya con el tema elegido, sin parpadeo.

export type Theme = "dark" | "light";

export const THEME_COOKIE = "lc_theme";
export const DEFAULT_THEME: Theme = "dark";

export function parseTheme(value: string | undefined): Theme {
  return value === "light" ? "light" : DEFAULT_THEME;
}
