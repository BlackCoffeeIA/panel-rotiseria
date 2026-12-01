import { describe, expect, it } from "vitest";
import { centsToPesosInput, parsePesosToCents } from "@/lib/money";

describe("pesos ↔ centavos (sin float)", () => {
  it("interpreta el formato argentino", () => {
    expect(parsePesosToCents("8500")).toBe(850000);
    expect(parsePesosToCents("8.500")).toBe(850000);
    expect(parsePesosToCents("8.500,50")).toBe(850050);
    expect(parsePesosToCents("8.500,5")).toBe(850050);
    expect(parsePesosToCents("$ 1.500")).toBe(150000);
    expect(parsePesosToCents("0,99")).toBe(99);
    expect(parsePesosToCents("1.000.000")).toBe(100000000);
  });

  it("evita los errores clásicos de punto flotante", () => {
    // 0,1 + 0,2 en float da 0.30000000000000004; en centavos es exacto.
    expect(parsePesosToCents("0,10")! + parsePesosToCents("0,20")!).toBe(30);
    expect(parsePesosToCents("19,99")).toBe(1999);
    expect(parsePesosToCents("1.234,56")).toBe(123456);
  });

  it("rechaza textos inválidos", () => {
    for (const input of ["", "abc", "8,500,00", "8.50", "1,234", "-100", "8.500,505", "12.34.567"]) {
      expect(parsePesosToCents(input)).toBeNull();
    }
  });

  it("vuelve a texto editable", () => {
    expect(centsToPesosInput(850000)).toBe("8.500");
    expect(centsToPesosInput(850050)).toBe("8.500,50");
    expect(centsToPesosInput(5)).toBe("0,05");
    expect(centsToPesosInput(100000000)).toBe("1.000.000");
  });

  it("ida y vuelta conserva el importe", () => {
    for (const cents of [0, 1, 99, 100, 150050, 2150000, 99999999]) {
      expect(parsePesosToCents(centsToPesosInput(cents))).toBe(cents);
    }
  });
});
