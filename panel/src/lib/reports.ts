// Reglas de Reportes. Módulo puro: lo usan la página (servidor), los gráficos y los tests.
// Todo se calcula con pedidos reales; nada se inventa ni se completa con datos de ejemplo.

import { addDays, businessDay, isDay } from "@/lib/business-days";

export interface ReportRange {
  from: string;
  to: string;
}

/** Rango por defecto: últimos 30 días, hoy incluido. */
export const DEFAULT_REPORT_DAYS = 30;
/** Rango máximo: un año. Rangos más largos se recortan desde "hasta" hacia atrás. */
export const MAX_REPORT_DAYS = 366;
/** Un solo día: la serie va por hora. Hasta este largo, por día; más largo, por mes. */
export const MAX_DAILY_DAYS = 62;

export const REPORT_QUICK_RANGES = [
  { kind: "today", label: "Hoy" },
  { kind: "7d", label: "7 días" },
  { kind: "30d", label: "30 días" },
  { kind: "thisMonth", label: "Este mes" },
  { kind: "lastMonth", label: "Mes anterior" },
] as const;
export type ReportQuickRange = (typeof REPORT_QUICK_RANGES)[number]["kind"];

/** Cantidad de días del rango, ambos extremos incluidos. */
export function rangeDays(range: ReportRange): number {
  return Math.round((Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 86_400_000) + 1;
}

export function reportQuickRange(kind: ReportQuickRange, now: Date = new Date()): ReportRange {
  const today = businessDay(now);
  const monthStart = `${today.slice(0, 8)}01`;
  switch (kind) {
    case "today":
      return { from: today, to: today };
    case "7d":
      return { from: addDays(today, -6), to: today };
    case "30d":
      return { from: addDays(today, -29), to: today };
    case "thisMonth":
      return { from: monthStart, to: today };
    case "lastMonth": {
      const lastDay = addDays(monthStart, -1);
      return { from: `${lastDay.slice(0, 8)}01`, to: lastDay };
    }
  }
}

/** Lee el rango de la URL. Valores inválidos se ignoran; desde > hasta se invierte; más de un año se recorta. */
export function parseReportRange(params: Record<string, string | undefined>, now: Date = new Date()): ReportRange {
  const defaults = reportQuickRange("30d", now);
  let from = isDay(params.from) ? params.from : defaults.from;
  let to = isDay(params.to) ? params.to : defaults.to;
  if (from > to) [from, to] = [to, from];
  if (rangeDays({ from, to }) > MAX_REPORT_DAYS) from = addDays(to, -(MAX_REPORT_DAYS - 1));
  return { from, to };
}

/** Período anterior de igual largo, justo antes del rango (30 días → los 30 días previos). */
export function previousRange(range: ReportRange): ReportRange {
  const days = rangeDays(range);
  return { from: addDays(range.from, -days), to: addDays(range.from, -1) };
}

export function reportHref(range: ReportRange): string {
  return `/reportes?${new URLSearchParams({ from: range.from, to: range.to })}`;
}

/** Variación porcentual redondeada. null si el período anterior no tiene datos (no hay base para comparar). */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

/** Promedio entero en centavos (nunca float en importes); null sin pedidos. */
export function averageCents(totalCents: number, count: number): number | null {
  return count === 0 ? null : Math.round(totalCents / count);
}

export type Granularity = "hour" | "day" | "month";

export function granularity(range: ReportRange): Granularity {
  const days = rangeDays(range);
  return days === 1 ? "hour" : days <= MAX_DAILY_DAYS ? "day" : "month";
}

export interface SeriesPoint {
  /** HH (hora, 00 a 23), YYYY-MM-DD (día) o YYYY-MM (mes). */
  bucket: string;
  salesCents: number;
  orders: number;
}

/**
 * Completa la serie con ceros para que cada hora/día/mes del rango aparezca (un día sin pedidos es un dato real: 0).
 * Las horas van de 0 a 23: el filtro de un día corta a la medianoche de Buenos Aires.
 */
export function fillSeries(range: ReportRange, rows: SeriesPoint[]): SeriesPoint[] {
  const byBucket = new Map(rows.map((row) => [row.bucket, row]));
  const buckets: string[] = [];
  const unit = granularity(range);
  if (unit === "hour") {
    for (let hour = 0; hour < 24; hour++) buckets.push(String(hour).padStart(2, "0"));
  } else if (unit === "day") {
    for (let day = range.from; day <= range.to; day = addDays(day, 1)) buckets.push(day);
  } else {
    for (let month = range.from.slice(0, 7); month <= range.to.slice(0, 7); month = addDays(`${month}-01`, 32).slice(0, 7)) buckets.push(month);
  }
  return buckets.map((bucket) => byBucket.get(bucket) ?? { bucket, salesCents: 0, orders: 0 });
}

/** El día del negocio arranca a las 6: así los pedidos de pasada la medianoche quedan al final, no al principio. */
export const HOUR_ORDER = [...Array.from({ length: 18 }, (_, i) => i + 6), 0, 1, 2, 3, 4, 5];

/**
 * Pedidos por hora en el orden del día del negocio, recortando las horas vacías del principio y del final
 * (las del medio quedan en 0). Sin pedidos devuelve [].
 */
export function hourlyWindow(counts: { hour: number; orders: number }[]): { hour: number; orders: number }[] {
  const byHour = new Map(counts.map((c) => [c.hour, c.orders]));
  const all = HOUR_ORDER.map((hour) => ({ hour, orders: byHour.get(hour) ?? 0 }));
  const first = all.findIndex((h) => h.orders > 0);
  if (first === -1) return [];
  let last = all.length - 1;
  while (all[last]!.orders === 0) last--;
  return all.slice(first, last + 1);
}

/** Porcentaje entero de una parte sobre el total; 0 si el total es 0. */
export function share(part: number, total: number): number {
  return total === 0 ? 0 : Math.round((part / total) * 100);
}

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** Etiqueta corta de un bucket: "21 h" para horas, "12/10" para días, "oct 26" para meses. */
export function bucketLabel(bucket: string): string {
  if (bucket.length === 2) return `${Number(bucket)} h`;
  if (bucket.length === 7) return `${MONTHS[Number(bucket.slice(5, 7)) - 1]} ${bucket.slice(2, 4)}`;
  return `${Number(bucket.slice(8, 10))}/${Number(bucket.slice(5, 7))}`;
}

/** Etiqueta completa de un bucket (tooltip y tabla): "21:00 a 21:59", "12/10/26" u "oct 26". */
export function bucketFullLabel(bucket: string): string {
  if (bucket.length === 2) return `${Number(bucket)}:00 a ${Number(bucket)}:59`;
  return bucket.length === 7 ? bucketLabel(bucket) : dayLabel(bucket);
}

/** "12/10/26" a partir de YYYY-MM-DD. */
export function dayLabel(day: string): string {
  return `${Number(day.slice(8, 10))}/${Number(day.slice(5, 7))}/${day.slice(2, 4)}`;
}

/** Valores redondos para el eje Y: desde 0, unas 4 marcas "lindas" que cubren el máximo. `integer` para cantidades. */
export function niceTicks(max: number, options: { count?: number; integer?: boolean } = {}): number[] {
  if (max <= 0) return [0, 1];
  const rough = max / (options.count ?? 4);
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10]
    .map((m) => m * magnitude)
    .find((s) => s >= rough && (!options.integer || Number.isInteger(s)))!;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

const oneDecimal = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });

/** Importe abreviado para ejes: "$ 800", "$ 300 mil", "$ 1,2 M". Solo para mostrar (los cálculos siguen en centavos). */
export function formatCompactCents(cents: number): string {
  const pesos = cents / 100;
  if (Math.abs(pesos) >= 1_000_000) return `$ ${oneDecimal.format(pesos / 1_000_000)} M`;
  if (Math.abs(pesos) >= 1_000) return `$ ${oneDecimal.format(pesos / 1_000)} mil`;
  return `$ ${oneDecimal.format(pesos)}`;
}
