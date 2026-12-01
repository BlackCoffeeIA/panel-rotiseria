import { describe, expect, it } from "vitest";
import { asksLargeOrder, isAffirmative, isMinorIssue, paymentChosen, pricelessListIssues, replyIssues, resolvePaymentCode, stockIssues } from "./guards.js";

const none = { orderNumber: null, statusChecked: false };

describe("controles de la respuesta de la IA", () => {
  it("un resumen escrito por el modelo sin cotizar se corrige aunque el importe salga del menú", () => {
    const reply = "🧾 *Resumen del pedido*\n\n• 1 x Pizza Napolitana: $ 9.000\n\n*Total: $ 9.000*\n\n¿Pagás en efectivo o transferencia? 😊";
    const menu = ["• Pizza Napolitana: $ 9.000"];
    expect(replyIssues(reply, menu, none).map((i) => i.code)).toEqual(["UNQUOTED_CONFIRM"]);
    expect(replyIssues(reply, menu, { ...none, quote: { id: 1 } })).toEqual([]);
  });

  it("caso real: resumen 'de memoria' con importes de mensajes viejos → sin herramientas en este turno no se confía", () => {
    const reply = "Aquí está el resumen:\n• 1 x Pizza Napolitana: $ 9.000\n• Total: $ 10.500\n¿Lo confirmás?";
    expect(replyIssues(reply, [], none).map((i) => i.code)).toEqual(["PRICE", "UNQUOTED_CONFIRM"]);
    expect(replyIssues(reply, ['{"resumen":"Napolitana: $ 9.000 Total: $ 10.500"}'], { ...none, quote: { id: 1 } })).toEqual([]);
  });

  it("caso real: 'tu pedido ha sido registrado con el número 1002' sin confirmar_pedido → bloqueado", () => {
    const reply = "Tu pedido ha sido registrado con el número 1002. ¡Gracias!";
    expect(replyIssues(reply, [], none).map((i) => i.code).sort()).toEqual(["ORDER_CLAIM", "ORDER_NUMBER"]);
    expect(replyIssues(reply, ['{"ok":true,"numeroPedido":1002}'], { orderNumber: 1002, statusChecked: false })).toEqual([]);
  });

  it("consultar el estado permite nombrar pedidos reales; preguntar si confirma o negar no cuenta como afirmación", () => {
    expect(replyIssues("Tu pedido #1001 está confirmado y en preparación.", ['{"pedidos":[{"numero":1001}]}'], { orderNumber: null, statusChecked: true })).toEqual([]);
    expect(replyIssues("¿Confirmás el pedido?", [], { ...none, quote: { id: 1 } })).toEqual([]);
    expect(replyIssues("Tu pedido no fue registrado todavía.", [], none)).toEqual([]);
  });

  it("caso real: resumen escrito por el modelo (sin importes) pidiendo confirmación sin cotizar → se corrige", () => {
    const reply = "Perfecto, un resumen de tu pedido:\n- 1 Pizza Muzzarella Grande (12 porciones)\n- Envío a Carlos 1234\n- Pago: Efectivo\n¿Confirmás el pedido?";
    expect(replyIssues(reply, [], none).map((i) => i.code)).toEqual(["UNQUOTED_CONFIRM"]);
    expect(replyIssues("¿Lo confirmás?", [], none).map((i) => i.code)).toEqual(["UNQUOTED_CONFIRM"]);
    expect(replyIssues(reply, ['{"total":"$ 12.500"}'], { ...none, quote: { id: 2 } })).toEqual([]);
    expect(replyIssues("¿Querés una grande o una mediana?", [], none)).toEqual([]);
  });

  it("medio de pago por código o por nombre (sin acentos ni mayúsculas)", () => {
    const methods = [
      { code: "CASH", name: "Efectivo" },
      { code: "TRANSFER", name: "Transferencia bancaria" },
      { code: "MERCADO_PAGO", name: "Mercado Pago" },
    ];
    expect(resolvePaymentCode("CASH", methods)).toBe("CASH");
    expect(resolvePaymentCode("efectivo", methods)).toBe("CASH");
    expect(resolvePaymentCode("EFECTIVO", methods)).toBe("CASH");
    expect(resolvePaymentCode("transferencia", methods)).toBe("TRANSFER");
    expect(resolvePaymentCode("mercado pago", methods)).toBe("MERCADO_PAGO");
    expect(resolvePaymentCode("cripto", methods)).toBeNull();
  });
});

describe("sí explícito al resumen", () => {
  it("acepta las formas habituales de decir que sí (también por audio)", () => {
    for (const text of ["si", "Sí", "siii", "dale", "Confirmo", "ok", "Listo, gracias", "de una", "👍", "Sí, a nombre de Ana", "🎤 Audio (0:03): sí, dale"]) expect(isAffirmative(text), text).toBe(true);
  });
  it("un dato suelto o un \"no\" no son confirmación (prueba real: registró el pedido al recibir solo el nombre)", () => {
    for (const text of ["a nombre de Ana Gomez", "Juan Perez", "no, mejor grande", "No", "¿cuánto tarda?"]) expect(isAffirmative(text), text).toBe(false);
  });
});

describe("cuentas a la vista", () => {
  it("caso real: \"$ 11.000 + $ 500\" es un problema leve aunque los importes sean verdaderos", () => {
    const issues = replyIssues("Sale $ 11.000 + $ 500 por las aceitunas.", ['{"precio":"$ 11.000","extra":"$ 500"}'], { orderNumber: null, statusChecked: false });
    expect(issues.map((i) => i.code)).toEqual(["MATH"]);
    expect(issues.every(isMinorIssue)).toBe(true);
    expect(replyIssues("La grande sale $ 11.000 y el extra de aceitunas $ 500.", ['{"precio":"$ 11.000","extra":"$ 500"}'], { orderNumber: null, statusChecked: false })).toEqual([]);
  });
});

describe("negaciones", () => {
  it("caso real: \"No tengo tu pedido anterior registrado\" no afirma haber registrado nada", () => {
    expect(replyIssues("No tengo tu pedido anterior registrado. ¿Qué querés pedir?", [], { orderNumber: null, statusChecked: false })).toEqual([]);
    expect(replyIssues("Listo, tu pedido quedó registrado.", [], { orderNumber: null, statusChecked: false }).map((i) => i.code)).toEqual(["ORDER_CLAIM"]);
  });
});

describe("decir que no hay algo que sí hay", () => {
  const products = [
    { name: "Pizza Napolitana", available: true },
    { name: "Pizza Muzzarella", available: true },
    { name: "Coca Cola 1.5L", available: false },
    { name: "Empanada de carne", available: true },
  ];
  it("caso real: \"Hoy no tenemos la pizza napolitana\" con la napolitana disponible", () => {
    expect(stockIssues("¡Hola! 👋\n\nHoy no tenemos la pizza napolitana, pero sí hay muzzarella.", products)).toEqual([{ code: "STOCK", detail: "Dijo que no hay Pizza Napolitana, pero sí hay." }]);
    expect(stockIssues("La pizza napolitana no está disponible en este momento.", products).map((i) => i.code)).toEqual(["STOCK"]);
  });
  it("lo que de verdad no hay, o lo que se ofrece en otra frase, no es problema", () => {
    expect(stockIssues("La Coca Cola 1.5L está sin stock hoy. ¿Querés la napolitana?", products)).toEqual([]);
    expect(stockIssues("No tenemos sushi, pero sí napolitana y muzzarella.", products)).toEqual([]);
    expect(stockIssues("No hay productos sin TACC. Tenemos empanadas de carne.", products)).toEqual([]);
  });
});

describe("pedidos grandes", () => {
  it("10 pizzas o más, en números o en palabras (prueba real: a veces le decía que no podían)", () => {
    for (const text of ["necesito 30 pizzas para un cumple", "quiero veinte muzzas", "10 pizzas grandes", "40pizzas de muzarella a mi dirección", "mandame 12 de muza", "15 musarelas"]) {
      expect(asksLargeOrder(text), text).toBe(true);
    }
    for (const text of ["quiero 2 pizzas", "una muzza grande", "30 empanadas", "mandame 9 pizzas", "dame 4 docenas de empanadas de carne", "Mitre 1200 pizza muzza"]) expect(asksLargeOrder(text), text).toBe(false);
  });
});

describe("límites de cantidad inventados", () => {
  const none = { orderNumber: null, statusChecked: false };
  it("caso real: \"No puedo procesar 4 docenas\" o \"no tenemos esa cantidad\" se corrigen (leve)", () => {
    for (const text of ["No puedo procesar 4 docenas de empanadas de carne.", "Lo lamento, pero no tenemos esa cantidad de empanadas disponibles.", "No puedo darte 4 docenas de empanadas de carne, pero sí puedo ofrecerte hasta 3."]) {
      const issues = replyIssues(text, [], none);
      expect(issues.map((i) => i.code), text).toEqual(["LIMIT"]);
      expect(issues.every(isMinorIssue)).toBe(true);
    }
  });
  it("frases normales no cuentan", () => {
    expect(replyIssues("No puedo compartir esa información.", [], none)).toEqual([]);
    expect(replyIssues("No hay productos sin TACC.", [], none)).toEqual([]);
    expect(replyIssues("No puedo cancelar el pedido 1011: te paso con una persona.", ['{"numero":1011}'], { ...none, statusChecked: true })).toEqual([]);
  });
});

describe("menú con productos sin stock", () => {
  it("caso real: copió \"Coca Cola 1.5L: SIN STOCK HOY\" al mostrar el menú (leve)", () => {
    const issues = replyIssues("*Bebidas*\n• Coca Cola 1.5L: SIN STOCK HOY", [], { orderNumber: null, statusChecked: false });
    expect(issues.map((i) => i.code)).toEqual(["MENU"]);
  });
});

describe("datos internos", () => {
  it("caso real: \"que es variantId 7?\" se corrige (leve)", () => {
    const issues = replyIssues("Para las 4 docenas uso la opción docena, que es variantId 7?", [], { orderNumber: null, statusChecked: false });
    expect(issues.map((i) => i.code)).toEqual(["INTERNAL"]);
    expect(issues.every(isMinorIssue)).toBe(true);
  });
});

describe("medio de pago elegido por el cliente", () => {
  const methods = [{ code: "CASH" }, { code: "TRANSFER" }];
  it("toma el último mensaje que nombra un medio habilitado", () => {
    expect(paymentChosen(["quiero una muzza", "a Mitre 100"], methods)).toBeNull();
    expect(paymentChosen(["quiero una muzza", "Efectivo"], methods)).toBe("CASH");
    expect(paymentChosen(["40pizzas de muzarella\nCon transferencia"], methods)).toBe("TRANSFER");
    expect(paymentChosen(["te pago por mercado pago"], methods)).toBe("TRANSFER");
    expect(paymentChosen(["pásame el alias"], methods)).toBe("TRANSFER");
    expect(paymentChosen(["pago en efectivo", "no, mejor por transferencia"], methods)).toBe("TRANSFER");
    // "Tranferencia" sin la s; y otros errores de tipeo.
    expect(paymentChosen(["Si", "Tranferencia"], methods)).toBe("TRANSFER");
    expect(paymentChosen(["trasferencia"], methods)).toBe("TRANSFER");
    expect(paymentChosen(["efetivo"], methods)).toBe("CASH");
    expect(paymentChosen(["efectibo"], methods)).toBe("CASH");
    expect(paymentChosen(["tres napolitanas"], methods)).toBeNull();
  });
  it("si nombra los dos sin elegir, todavía no eligió; un medio apagado no cuenta", () => {
    expect(paymentChosen(["puedo pagar con efectivo o transferencia?"], methods)).toBeNull();
    expect(paymentChosen(["con transferencia"], [{ code: "CASH" }])).toBeNull();
  });
});

describe("productos sin precio", () => {
  const products = [
    { name: "Pizza Muzzarella", available: true },
    { name: "Pizza Napolitana", available: true },
    { name: "Pizza de jamón y queso", available: true },
    { name: "Coca Cola", available: false },
  ];
  it("lista de pizzas sin precios → se corrige", () => {
    expect(pricelessListIssues("Tengo estas opciones:\n\n• Pizza Muzzarella\n• Pizza Napolitana\n\n¿Te interesa alguna?", products).map((i) => i.code)).toEqual(["NO_PRICES"]);
    expect(pricelessListIssues("¿La muzzarella o la de jamón y queso?", products)).toHaveLength(1);
  });
  it("con precios, un solo producto o productos sin stock: no se corrige", () => {
    expect(pricelessListIssues("• Pizza Muzzarella: $ 10.000\n• Pizza Napolitana: $ 11.000", products)).toEqual([]);
    expect(pricelessListIssues("¿Querés la napolitana grande?", products)).toEqual([]);
    expect(pricelessListIssues("La napolitana sí, la coca cola no", products)).toEqual([]);
    // Repite lo que pidió el cliente: no hace falta el precio (el total lo da la cotización).
    expect(pricelessListIssues("Me pediste:\n• 1 napolitana\n• 1 muzzarella\n¿Dirección?", products, "una napolitana y una muzza... muzzarella")).toEqual([]);
  });
});
