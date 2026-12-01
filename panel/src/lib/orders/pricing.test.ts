import { describe, expect, it } from "vitest";
import { balanceDue, calculateTotals } from "@/lib/orders/pricing";

describe("cálculo de totales en centavos", () => {
  it("suma variantes, extras, cantidades y envío", () => {
    // 2 × Muzzarella grande ($ 11.000) con aceitunas ($ 500) + 1 Coca ($ 3.000) + envío $ 1.500
    const totals = calculateTotals(
      [
        { unitPriceCents: 1_100_000, extrasCents: [50_000], quantity: 2 },
        { unitPriceCents: 300_000, extrasCents: [], quantity: 1 },
      ],
      150_000,
    );
    expect(totals.lines).toEqual([
      { unitPriceCents: 1_100_000, extrasUnitCents: 50_000, lineTotalCents: 2_300_000 },
      { unitPriceCents: 300_000, extrasUnitCents: 0, lineTotalCents: 300_000 },
    ]);
    expect(totals.subtotalCents).toBe(2_600_000);
    expect(totals.totalCents).toBe(2_750_000);
  });

  it("es exacto con importes que en punto flotante darían error", () => {
    // 0.1 + 0.2 en pesos: 10 + 20 centavos = 30 centavos exactos.
    const totals = calculateTotals([{ unitPriceCents: 10, extrasCents: [20], quantity: 3 }], 0);
    expect(totals.totalCents).toBe(90);
  });

  it("rechaza importes no enteros, negativos o cantidades inválidas", () => {
    expect(() => calculateTotals([{ unitPriceCents: 10.5, extrasCents: [], quantity: 1 }], 0)).toThrow();
    expect(() => calculateTotals([{ unitPriceCents: -1, extrasCents: [], quantity: 1 }], 0)).toThrow();
    expect(() => calculateTotals([{ unitPriceCents: 1, extrasCents: [0.1], quantity: 1 }], 0)).toThrow();
    expect(() => calculateTotals([{ unitPriceCents: 1, extrasCents: [], quantity: 0 }], 0)).toThrow();
    expect(() => calculateTotals([], -5)).toThrow();
  });

  it("pedido vacío: total = envío", () => {
    expect(calculateTotals([], 150_000).totalCents).toBe(150_000);
  });

  it("saldo pendiente nunca negativo", () => {
    expect(balanceDue(1000, 400)).toBe(600);
    expect(balanceDue(1000, 1000)).toBe(0);
    expect(balanceDue(1000, 1500)).toBe(0);
  });
});
