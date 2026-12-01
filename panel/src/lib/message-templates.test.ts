import { describe, expect, it } from "vitest";
import { isOrderNoticeCode, previewTemplate, templateProblem } from "@/lib/message-templates";

describe("avisos de pedidos por WhatsApp", () => {
  it("solo se aceptan las variables que el bot reemplaza", () => {
    expect(templateProblem("¡{nombre}, tu pedido #{pedido} de {negocio} salió!")).toBeNull();
    expect(templateProblem("Hola {cliente}")).toMatch(/\{cliente\}/);
    expect(templateProblem("   ")).toMatch(/obligatorio/);
    expect(templateProblem("x".repeat(1001))).toMatch(/1000/);
  });

  it("vista previa con datos de ejemplo y solo los avisos que el bot sabe mandar", () => {
    expect(previewTemplate("¡{nombre}, tu pedido #{pedido} salió! — {negocio}", "Rotisería Don Pepe")).toBe("¡Ana, tu pedido #1024 salió! — Rotisería Don Pepe");
    expect(isOrderNoticeCode("ORDER_OUT_FOR_DELIVERY")).toBe(true);
    expect(isOrderNoticeCode("WELCOME")).toBe(false);
  });
});
