import { describe, expect, it } from "vitest";
import { describeHours, hoursProblem, isOpenAt, localTime, type OpeningHour } from "@/lib/business-hours";

// Fechas en hora argentina (UTC-3, sin horario de verano).
const at = (iso: string) => new Date(`${iso}-03:00`);
const HOURS: OpeningHour[] = [
  { dayOfWeek: 5, opensAt: "19:00", closesAt: "01:00", isActive: true }, // viernes, cierra el sábado 01:00
  { dayOfWeek: 1, opensAt: "12:00", closesAt: "15:00", isActive: true }, // lunes al mediodía
  { dayOfWeek: 2, opensAt: "12:00", closesAt: "15:00", isActive: false }, // martes inactivo
];

describe("horarios de atención", () => {
  it("hora local argentina", () => {
    expect(localTime(at("2026-10-16T20:30:00"))).toEqual({ dayOfWeek: 5, minute: 20 * 60 + 30 });
  });

  it("abierto dentro del turno, cerrado fuera", () => {
    expect(isOpenAt(HOURS, at("2026-10-12T12:00:00"))).toBe(true); // lunes 12:00
    expect(isOpenAt(HOURS, at("2026-10-12T15:00:00"))).toBe(false); // lunes 15:00 (ya cerró)
    expect(isOpenAt(HOURS, at("2026-10-13T13:00:00"))).toBe(false); // martes inactivo
  });

  it("turno que termina pasada la medianoche", () => {
    expect(isOpenAt(HOURS, at("2026-10-16T23:59:00"))).toBe(true); // viernes
    expect(isOpenAt(HOURS, at("2026-10-17T00:30:00"))).toBe(true); // sábado de madrugada
    expect(isOpenAt(HOURS, at("2026-10-17T01:00:00"))).toBe(false);
    expect(isOpenAt(HOURS, at("2026-10-16T18:59:00"))).toBe(false);
  });

  it("descripción de lunes a domingo, solo turnos activos", () => {
    expect(describeHours(HOURS)).toEqual(["Lunes: 12:00 a 15:00", "Viernes: 19:00 a 01:00"]);
  });

  it("validación de turnos: formato, apertura distinta del cierre y sin superposiciones", () => {
    const shift = (dayOfWeek: number, opensAt: string, closesAt: string, isActive = true): OpeningHour => ({ dayOfWeek, opensAt, closesAt, isActive });
    expect(hoursProblem([])).toBeNull();
    expect(hoursProblem(HOURS)).toBeNull();
    // Mediodía y noche el mismo día.
    expect(hoursProblem([shift(1, "12:00", "15:00"), shift(1, "19:00", "00:00")])).toBeNull();
    expect(hoursProblem([shift(1, "9:00", "15:00")])).toMatch(/HH:MM/);
    expect(hoursProblem([shift(1, "18:00", "18:00")])).toMatch(/no pueden ser iguales/);
    expect(hoursProblem([shift(1, "12:00", "16:00"), shift(1, "15:00", "20:00")])).toMatch(/Lunes: hay turnos que se superponen/);
    // El viernes cierra a la 01:00 y el sábado abre a las 00:30.
    expect(hoursProblem([shift(5, "19:00", "01:00"), shift(6, "00:30", "03:00")])).toMatch(/Viernes/);
    // Del domingo al lunes.
    expect(hoursProblem([shift(0, "20:00", "02:00"), shift(1, "01:00", "03:00")])).toMatch(/Domingo/);
    // Un turno inactivo no se compara.
    expect(hoursProblem([shift(1, "12:00", "16:00"), shift(1, "15:00", "20:00", false)])).toBeNull();
    expect(hoursProblem([shift(2, "08:00", "09:00"), shift(2, "10:00", "11:00"), shift(2, "12:00", "13:00"), shift(2, "14:00", "15:00")])).toMatch(/máximo 3/);
  });
});
