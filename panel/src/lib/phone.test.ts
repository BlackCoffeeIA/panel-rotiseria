import { describe, expect, it } from "vitest";
import { formatPhone, normalizePhone } from "@/lib/phone";

describe("normalización de teléfonos", () => {
  it("normaliza celulares argentinos a +549…", () => {
    const expected = "+5491123456789";
    for (const input of ["11 2345-6789", "1123456789", "011 15 2345-6789", "01115 23456789", "+54 9 11 2345-6789", "+54 11 2345-6789", "5491123456789", "0054 9 11 2345 6789"]) {
      expect(normalizePhone(input), input).toBe(expected);
    }
  });

  it("maneja códigos de área del interior", () => {
    expect(normalizePhone("0351 15 123-4567")).toBe("+5493511234567"); // Córdoba (3 dígitos)
    expect(normalizePhone("351 123-4567")).toBe("+5493511234567");
    expect(normalizePhone("02320 15 41-2345")).toBe("+5492320412345"); // 4 dígitos
  });

  it("respeta números de otros países", () => {
    expect(normalizePhone("+1 (415) 555-2671")).toBe("+14155552671");
    expect(normalizePhone("+598 99 123 456")).toBe("+59899123456");
  });

  it("rechaza números inválidos", () => {
    for (const input of ["", "123", "abc", "11 2345", "+54 11 23", "0000000000"]) {
      expect(normalizePhone(input), input).toBeNull();
    }
  });

  it("formatea para mostrar", () => {
    expect(formatPhone("+5491123456789")).toBe("11 2345-6789");
    expect(formatPhone("+5493511234567")).toBe("351 123-4567");
    expect(formatPhone("+14155552671")).toBe("+14155552671");
  });
});
