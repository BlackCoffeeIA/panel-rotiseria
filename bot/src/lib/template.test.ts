import { describe, expect, it } from "vitest";
import { firstName, renderTemplate } from "./template.js";

describe("plantillas", () => {
  it("reemplaza variables conocidas y deja las desconocidas", () => {
    expect(renderTemplate("¡{nombre}, tu pedido #{pedido} está listo! {otra}", { nombre: "María", pedido: "1035" })).toBe(
      "¡María, tu pedido #1035 está listo! {otra}",
    );
  });
  it("usa el primer nombre ignorando prefijos", () => {
    expect(firstName("[DEMO] María López")).toBe("María");
    expect(firstName("Juan")).toBe("Juan");
  });
});
