import { describe, expect, it } from "vitest";
import { formatCents, formatDuration, formatWhen, initials } from "@/lib/format";

describe("formato de importes", () => {
  it("formatea centavos en pesos argentinos", () => {
    expect(formatCents(150000)).toBe("$ 1.500");
    expect(formatCents(2150000)).toBe("$ 21.500");
    expect(formatCents(150050)).toBe("$ 1.500,5");
    expect(formatCents(0)).toBe("$ 0");
  });

  it("rechaza importes no enteros", () => {
    expect(() => formatCents(10.5)).toThrow();
  });
});


describe("iniciales", () => {
  it("ignora prefijos que no son palabras", () => {
    expect(initials("[DEMO] Carla Gómez")).toBe("CG");
    expect(initials("María")).toBe("M");
    expect(initials("  ")).toBe("");
    expect(initials("Ángela Ñandú")).toBe("ÁÑ");
  });
});

describe("fecha u hora", () => {
  // 2026-10-13 02:30 UTC = 2026-10-12 23:30 en Buenos Aires.
  const now = new Date("2026-10-13T02:30:00Z");

  it("muestra solo la hora si es de hoy en Buenos Aires", () => {
    expect(formatWhen("2026-10-12T15:20:00Z", now)).toBe("12:20");
    expect(formatWhen("2026-10-13T01:00:00Z", now)).toBe("22:00");
  });

  it("agrega la fecha si es de otro día", () => {
    expect(formatWhen("2026-10-12T02:00:00Z", now)).toBe("11/10/26, 23:00");
  });
});

describe("duraciones", () => {
  it("pasa de minutos a horas y días para que se lea de un vistazo", () => {
    expect(formatDuration(0)).toBe("0 min");
    expect(formatDuration(45)).toBe("45 min");
    expect(formatDuration(60)).toBe("1 h");
    expect(formatDuration(90)).toBe("1 h 30 min");
    expect(formatDuration(1387)).toBe("23 h 7 min");
    expect(formatDuration(1440)).toBe("1 d");
    expect(formatDuration(1500)).toBe("1 d 1 h");
  });
});
