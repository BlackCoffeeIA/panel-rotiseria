import { describe, expect, it } from "vitest";
import { amountsIn, formatCents, unverifiedAmounts } from "./money.js";

describe("dinero en respuestas de la IA", () => {
  it("formato igual al del panel", () => {
    expect(formatCents(250000)).toBe("$ 2.500");
    expect(formatCents(250050)).toBe("$ 2.500,5");
  });

  it("detecta importes con signo o con la palabra pesos; ignora cantidades y números de pedido", () => {
    expect(amountsIn("La grande sale $ 11.000 y la chica $9.500,50")).toEqual([1100000, 950050]);
    expect(amountsIn("son 2.500 pesos")).toEqual([250000]);
    expect(amountsIn("Tu pedido #1035 con 2 pizzas")).toEqual([]);
  });

  it("un importe que no aparece en datos del sistema queda marcado", () => {
    const tool = '{"precio":"$ 11.000","envio":"$ 1.500"}';
    expect(unverifiedAmounts("La grande está $ 11.000 más $ 1.500 de envío", [tool])).toEqual([]);
    expect(unverifiedAmounts("La grande está $ 10.000", [tool])).toEqual([1000000]);
  });
});
