// Horarios de atención. Módulo puro (servidor, UI y tests).
import { DAY_NAMES } from "@/lib/format";

export interface OpeningHour {
  /** 0 = domingo … 6 = sábado. */
  dayOfWeek: number;
  /** "HH:MM". Si cierra a una hora menor o igual a la de apertura, cierra al día siguiente (18:00 → 01:00). */
  opensAt: string;
  closesAt: string;
  isActive: boolean;
}

const minutesOf = (time: string) => {
  const [hours, minutes] = time.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
};

const localParts = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Argentina/Buenos_Aires",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Día de la semana y minuto del día en hora argentina. */
export function localTime(date: Date): { dayOfWeek: number; minute: number } {
  const parts = Object.fromEntries(localParts.formatToParts(date).map((part) => [part.type, part.value]));
  return { dayOfWeek: WEEKDAYS.indexOf(parts.weekday ?? "Sun"), minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** ¿Está abierto en ese momento? Contempla turnos que terminan pasada la medianoche. */
export function isOpenAt(hours: OpeningHour[], date: Date): boolean {
  const { dayOfWeek, minute } = localTime(date);
  const yesterday = (dayOfWeek + 6) % 7;
  return hours.some((h) => {
    if (!h.isActive) return false;
    const opens = minutesOf(h.opensAt);
    const closes = minutesOf(h.closesAt);
    const overnight = closes <= opens;
    if (h.dayOfWeek === dayOfWeek) return overnight ? minute >= opens : minute >= opens && minute < closes;
    if (h.dayOfWeek === yesterday && overnight) return minute < closes;
    return false;
  });
}

/** "Lunes: 19:00 a 00:00" por cada turno activo, de lunes a domingo. */
export function describeHours(hours: OpeningHour[]): string[] {
  return [...hours]
    .filter((h) => h.isActive)
    .sort((a, b) => (a.dayOfWeek + 6) % 7 - (b.dayOfWeek + 6) % 7 || minutesOf(a.opensAt) - minutesOf(b.opensAt))
    .map((h) => `${DAY_NAMES[h.dayOfWeek]}: ${h.opensAt} a ${h.closesAt}`);
}

export const MAX_SHIFTS_PER_DAY = 3;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const WEEK_MINUTES = 7 * 24 * 60;

/**
 * Problema de un conjunto de turnos (o null si es válido): horas mal escritas, apertura igual al cierre, más de
 * MAX_SHIFTS_PER_DAY turnos por día o turnos activos que se pisan (también a través de la medianoche y del domingo
 * al lunes). Lo usan el formulario y el servidor.
 */
export function hoursProblem(hours: OpeningHour[]): string | null {
  for (const h of hours) {
    const day = DAY_NAMES[h.dayOfWeek];
    if (!day || !Number.isInteger(h.dayOfWeek)) return "Día inválido.";
    if (!TIME_PATTERN.test(h.opensAt) || !TIME_PATTERN.test(h.closesAt)) return `${day}: escribí las horas como HH:MM.`;
    if (h.opensAt === h.closesAt) return `${day}: la apertura y el cierre no pueden ser iguales.`;
  }
  for (let day = 0; day < 7; day++) {
    if (hours.filter((h) => h.dayOfWeek === day).length > MAX_SHIFTS_PER_DAY) return `${DAY_NAMES[day]}: máximo ${MAX_SHIFTS_PER_DAY} turnos.`;
  }
  const intervals = hours
    .filter((h) => h.isActive)
    .map((h) => {
      const start = h.dayOfWeek * 1440 + minutesOf(h.opensAt);
      const length = (minutesOf(h.closesAt) - minutesOf(h.opensAt) + 1440) % 1440;
      return { start, end: start + length, day: h.dayOfWeek };
    })
    .sort((a, b) => a.start - b.start);
  for (let i = 0; i < intervals.length; i++) {
    const current = intervals[i]!;
    // El siguiente turno (el primero de la semana para el último, que puede pasar del domingo al lunes).
    const next = intervals[(i + 1) % intervals.length]!;
    if (next === current) break;
    const nextStart = i + 1 < intervals.length ? next.start : next.start + WEEK_MINUTES;
    if (current.end > nextStart) return `${DAY_NAMES[current.day]}: hay turnos que se superponen.`;
  }
  return null;
}
