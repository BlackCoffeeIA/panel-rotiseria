// Días del negocio (America/Argentina/Buenos_Aires) en formato YYYY-MM-DD. Módulo puro: servidor, UI y tests.

// Misma zona que BUSINESS_TIMEZONE (src/lib/config.ts, que es server-only).
const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit" });

/** Día del negocio de un instante, "2026-10-12". */
export function businessDay(date: Date): string {
  return dayFormat.format(date);
}

/** Suma días a un YYYY-MM-DD (aritmética de calendario, sin horarios). */
export function addDays(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

/** Fecha de calendario válida en formato YYYY-MM-DD (rechaza 2026-02-30). */
export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  return year >= 2000 && year <= 2100 && addDays(value, 0) === value;
}
