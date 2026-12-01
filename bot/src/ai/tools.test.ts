import { describe, expect, it } from "vitest";
import type { PanelContext, PanelProduct, PanelQuote } from "./panel-client.js";
import { menuText, orderConfirmedMessage, parseOrderArgs, promptMenu, quoteSummary, sameAddress, searchProducts, weekSchedule } from "./tools.js";

const product = (overrides: Partial<PanelProduct>): PanelProduct => ({
  id: 1, category: "Pizzas", name: "Muzzarella", description: "", type: "SIMPLE", available: true, priceCents: 1000000, variants: [], extras: [], comboComponents: null, ...overrides,
});

describe("menú para WhatsApp", () => {
  it("lista ordenada por categoría con precios; tamaños en una línea; sin productos sin stock", () => {
    const text = menuText([
      product({ name: "Pizza de muza", priceCents: 1000000 }),
      product({ id: 2, name: "Pizza de jamón y queso", priceCents: null, variants: [{ id: 3, name: "Chica", priceCents: 900000, available: true }, { id: 4, name: "Grande", priceCents: 1200000, available: true }] }),
      product({ id: 5, category: "Hamburguesas", name: "Completa con papas", priceCents: 1500000 }),
      product({ id: 6, category: "Papas", name: "Papas con cheddar", priceCents: 700000, available: false }),
      product({ id: 7, category: "Papas", name: "Papas solas", priceCents: 500000 }),
    ]);
    expect(text).toBe(
      "*Pizzas*\n• Pizza de muza: $ 10.000\n• Pizza de jamón y queso: Chica $ 9.000 / Grande $ 12.000\n\n*Hamburguesas*\n• Completa con papas: $ 15.000\n\n*Papas*\n• Papas solas: $ 5.000",
    );
  });
});

describe("delivery con las zonas apagadas", () => {
  const order = { deliveryType: "DELIVERY" as const, paymentMethod: "CASH", items: [{ productId: 1, quantity: 1 }], address: { street: "Calle 123" } };
  const quote: PanelQuote = {
    items: [{ productName: "Pizza", variantName: null, quantity: 1, unitPriceCents: 1_000_000, extrasUnitCents: 0, lineTotalCents: 1_000_000, extras: [] }],
    subtotalCents: 1_000_000,
    deliveryFeeCents: 0,
    totalCents: 1_000_000,
  };
  const context = { zones: [], paymentMethods: [{ code: "CASH", name: "Efectivo" }] } as unknown as PanelContext;

  it("no exige zona (la exige el panel si están encendidas)", () => {
    const parsed = parseOrderArgs({ ...order, address: { street: "Calle 123" } });
    expect(parsed).toMatchObject({ deliveryType: "DELIVERY", address: { street: "Calle 123" } });
    expect(parsed).not.toHaveProperty("zoneId");
    expect(parseOrderArgs({ ...order, zoneId: "x" })).toBe("zoneId inválido (usá uno de info_negocio).");
  });

  it("el resumen dice envío sin cargo y el total es solo de los productos", () => {
    const text = quoteSummary(quote, order, context);
    expect(text).toContain("Envío: sin cargo");
    expect(text).toContain("Total: $ 10.000");
  });
});

describe("búsqueda de productos (prueba real: decía \"no tenemos\" a productos que había)", () => {
  const menu = [
    product({ id: 1, name: "Pizza Muzzarella", priceCents: null, extras: [{ id: 1, name: "Jamón", priceCents: 50000 }, { id: 2, name: "Rúcula", priceCents: 50000 }] }),
    product({ id: 2, name: "Pizza Napolitana" }),
    product({ id: 4, category: "Empanadas", name: "Empanada de jamón y queso" }),
    product({ id: 5, category: "Empanadas", name: "Empanada de carne" }),
    product({ id: 6, category: "Sánguches", name: "Milanesa con papas" }),
  ];
  const ids = (search: string) => searchProducts(menu, search).map((p) => p.id);

  it("abreviaturas, errores de tipeo y plurales", () => {
    expect(ids("muzza")).toEqual([1]);
    expect(ids("pisa napolitana")[0]).toBe(2);
    expect(ids("napolitna")).toEqual([2]);
    expect(ids("empanadas de jamon")[0]).toBe(4);
    expect(ids("mila")).toEqual([6]);
  });

  it("encuentra un extra dentro de otro producto y ordena por coincidencias", () => {
    expect(ids("muzza con jamon")[0]).toBe(1);
    expect(ids("pizza de rucula")[0]).toBe(1);
  });

  it("sin coincidencias devuelve vacío; sin palabras útiles, todo el menú", () => {
    expect(ids("sushi")).toEqual([]);
    expect(ids("")).toHaveLength(menu.length);
    expect(ids("una docena")).toHaveLength(menu.length);
  });
});

describe("horarios de la semana", () => {
  it("los días sin horario figuran como cerrado (prueba real: inventó un horario para el sábado); agrupa días seguidos con el mismo horario (prueba real: al resumir se comía días)", () => {
    expect(weekSchedule(["Lunes: 09:00 a 00:00", "Martes: 09:00 a 00:00", "Miércoles: 09:00 a 00:00", "Jueves: 09:00 a 00:00", "Viernes: 09:00 a 01:00"])).toBe(
      "Lunes a jueves: 09:00 a 00:00; Viernes: 09:00 a 01:00; Sábado y domingo: cerrado",
    );
    expect(weekSchedule(["Martes: 12:00 a 15:00", "Martes: 19:00 a 23:00"])).toBe("Lunes: cerrado; Martes: 12:00 a 15:00 y 19:00 a 23:00; Miércoles a domingo: cerrado");
  });
});

describe("menú para la IA", () => {
  it("marca lo que no hay en su categoría y suma los extras (prueba real: confundía la lista aparte de sin stock)", () => {
    const text = promptMenu([
      product({ name: "Muzzarella", extras: [{ id: 1, name: "Rúcula", priceCents: 70000 }] }),
      product({ id: 2, category: "Bebidas", name: "Coca Cola 1.5L", priceCents: 300000, available: false }),
    ]);
    expect(text).toBe("*Pizzas*\n• Muzzarella: $ 10.000\n  Extras: Rúcula $ 700\n\n*Bebidas*\n• Coca Cola 1.5L: SIN STOCK HOY (no se puede pedir)");
  });
});

describe("dirección del local", () => {
  it("detecta la dirección del local (prueba real: cotizó un delivery a la dirección del local) sin confundir números parecidos", () => {
    expect(sameAddress("[DEMO] Dirección de ejemplo 123", "[DEMO] Dirección de ejemplo 123")).toBe(true);
    expect(sameAddress("dirección de ejemplo 123", "[DEMO] Dirección de ejemplo 123")).toBe(true);
    expect(sameAddress("San Martín 4500", "San Martin 450")).toBe(false);
    expect(sameAddress("San Martín 450", "")).toBe(false);
  });
});

describe("dirección de entrega", () => {
  const base = { deliveryType: "DELIVERY", paymentMethod: "CASH", items: [{ productId: 1, quantity: 1 }] };
  it("exige calle y número (prueba real: cotizó con \"esperando dirección\")", () => {
    expect(parseOrderArgs({ ...base, address: { street: "esperando dirección" } })).toContain("calle y número");
    expect(parseOrderArgs({ ...base, address: { street: "Belgrano 220" } })).toMatchObject({ address: { street: "Belgrano 220" } });
    // Prueba real: el modelo separó el número de la calle.
    expect(parseOrderArgs({ ...base, address: { street: "Mitre", details: "100" } })).toMatchObject({ address: { street: "Mitre 100", details: "" } });
  });
});

describe("mensaje de pedido registrado", () => {
  it("total a pagar y aviso de delivery; solo promete avisar si el aviso está activado", () => {
    expect(orderConfirmedMessage({ number: 1012, totalText: "$ 28.000", deliveryType: "DELIVERY", willNotify: true })).toBe(
      "¡Perfecto! Tu pedido quedó registrado. ✅\n\nNúmero de pedido: *1012*\nTotal a pagar: *$ 28.000*\n\nTe avisamos cuando salga el delivery. 🛵\n¡Gracias por tu compra! 😊",
    );
    expect(orderConfirmedMessage({ number: 1, totalText: "$ 1", deliveryType: "DELIVERY", willNotify: false })).not.toContain("Te avisamos");
    expect(orderConfirmedMessage({ number: 1, totalText: "$ 1", deliveryType: "PICKUP", willNotify: true })).toContain("listo para retirar");
  });

  it("pago con transferencia: el sistema agrega los datos de Configuración (lo vacío no aparece)", () => {
    const text = orderConfirmedMessage({
      number: 1012,
      totalText: "$ 28.000",
      deliveryType: "DELIVERY",
      willNotify: true,
      transfer: { alias: "rotiseria.demo", cbu: "", holder: "Juan Pérez", bank: "", note: "Mandanos el comprobante 🙏" },
    });
    expect(text).toBe(
      "¡Perfecto! Tu pedido quedó registrado. ✅\n\nNúmero de pedido: *1012*\nTotal a pagar: *$ 28.000*\n\n💳 *Datos para la transferencia*\nAlias: *rotiseria.demo*\nTitular: Juan Pérez\nMandanos el comprobante 🙏\n\nTe avisamos cuando salga el delivery. 🛵\n¡Gracias por tu compra! 😊",
    );
  });
});
