// Formateo exclusivo de UI. Los importes viajan y se calculan siempre en centavos enteros.

const moneyFormat = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** 150000 → "$ 1.500" (los centavos solo se muestran si existen). */
export function formatCents(cents: number): string {
  if (!Number.isInteger(cents)) throw new Error("formatCents espera un entero en centavos");
  return moneyFormat.format(cents / 100).replace(/ /g, " ");
}

/** Iniciales para avatares: ignora palabras que no empiezan con letra (p. ej. "[DEMO]"). */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter((word) => /^\p{L}/u.test(word))
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join("");
}

/** Duración legible: 45 → "45 min", 90 → "1 h 30 min", 1387 → "23 h 7 min", 1500 → "1 d 1 h". */
export function formatDuration(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  if (total < 60) return `${total} min`;
  if (total < 24 * 60) {
    const rest = total % 60;
    return rest === 0 ? `${Math.floor(total / 60)} h` : `${Math.floor(total / 60)} h ${rest} min`;
  }
  const hours = Math.floor(total / 60) % 24;
  return hours === 0 ? `${Math.floor(total / 1440)} d` : `${Math.floor(total / 1440)} d ${hours} h`;
}

export const DAY_NAMES = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"] as const;

const timeFormat = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "America/Argentina/Buenos_Aires" });
const dateTimeFormat = new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short", hourCycle: "h23", timeZone: "America/Argentina/Buenos_Aires" });

/** Hora del negocio "12:20" a partir de un ISO. */
export function formatTime(iso: string): string {
  return timeFormat.format(new Date(iso));
}

/** Fecha y hora del negocio "11/10/26, 12:20". */
export function formatDateTime(iso: string): string {
  return dateTimeFormat.format(new Date(iso));
}

const dayFormat = new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeZone: "America/Argentina/Buenos_Aires" });

/** Solo la hora si es del día de hoy del negocio; si no, fecha y hora ("11/10/26, 12:20"). */
export function formatWhen(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  return dayFormat.format(date) === dayFormat.format(now) ? formatTime(iso) : formatDateTime(iso);
}
