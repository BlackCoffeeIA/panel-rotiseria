import { describe, expect, it } from "vitest";
import { parseCreateOrderInput, parsePaymentInput, parseTransitionInput, parseUpdateOrderInput } from "@/lib/validation/orders";

const base = { customerId: 1, deliveryType: "PICKUP", paymentMethod: "CASH", items: [{ productId: 1, quantity: 1 }] };

function fieldsOf(fn: () => unknown): Record<string, string> {
  try {
    fn();
  } catch (error) {
    return (error as { details?: { fields?: Record<string, string> } }).details?.fields ?? {};
  }
  throw new Error("se esperaba un error de validación");
}

describe("validación de pedidos", () => {
  it("acepta un retiro mínimo y descarta datos de entrega", () => {
    const input = parseCreateOrderInput({ ...base, addressId: 9, zoneId: 3 });
    expect(input).toMatchObject({ customerId: 1, deliveryType: "PICKUP", addressId: null, zoneId: null, confirm: false });
    expect(input.items).toEqual([{ productId: 1, variantId: null, quantity: 1, extraIds: [] }]);
  });

  it("ignora precios enviados por el cliente", () => {
    const input = parseCreateOrderInput({ ...base, totalCents: 1, items: [{ productId: 1, quantity: 2, unitPriceCents: 1, priceCents: 1 }] });
    expect(input.items[0]).toEqual({ productId: 1, variantId: null, quantity: 2, extraIds: [] });
    expect(input).not.toHaveProperty("totalCents");
  });

  it("DELIVERY exige una dirección (guardada o escrita); la zona la exige el servidor solo con las zonas encendidas", () => {
    const fields = fieldsOf(() => parseCreateOrderInput({ ...base, deliveryType: "DELIVERY" }));
    expect(fields).not.toHaveProperty("zoneId");
    expect(fields).toHaveProperty("address");
    expect(fieldsOf(() => parseCreateOrderInput({ ...base, deliveryType: "DELIVERY", zoneId: "x", address: { street: "Calle 1" } }))).toHaveProperty("zoneId");
    const withAddress = parseCreateOrderInput({ ...base, deliveryType: "DELIVERY", zoneId: 2, address: { street: "Calle 1" }, saveAddress: true });
    expect(withAddress).toMatchObject({ addressId: null, zoneId: 2, saveAddress: true, address: { street: "Calle 1", details: "" } });
  });

  it("valida ítems: al menos uno, cantidades 1–99, extras sin repetir", () => {
    expect(fieldsOf(() => parseCreateOrderInput({ ...base, items: [] }))).toHaveProperty("items");
    expect(fieldsOf(() => parseCreateOrderInput({ ...base, items: [{ productId: 1, quantity: 0 }] }))).toHaveProperty(["items.0.quantity"]);
    expect(fieldsOf(() => parseCreateOrderInput({ ...base, items: [{ productId: 1, quantity: 100 }] }))).toHaveProperty(["items.0.quantity"]);
    expect(fieldsOf(() => parseCreateOrderInput({ ...base, items: [{ productId: 1, quantity: 1.5 }] }))).toHaveProperty(["items.0.quantity"]);
    expect(fieldsOf(() => parseCreateOrderInput({ ...base, items: [{ productId: 1, quantity: 1, extraIds: [2, 2] }] }))).toHaveProperty(["items.0.extraIds"]);
    expect(fieldsOf(() => parseCreateOrderInput({ ...base, items: [{ productId: "1", quantity: 1 }] }))).toHaveProperty(["items.0.productId"]);
  });

  it("tipo de entrega y método de pago válidos", () => {
    const fields = fieldsOf(() => parseCreateOrderInput({ ...base, deliveryType: "DRONE", paymentMethod: "cash; DROP" }));
    expect(fields).toHaveProperty("deliveryType");
    expect(fields).toHaveProperty("paymentMethod");
  });

  it("la edición exige versión", () => {
    expect(fieldsOf(() => parseUpdateOrderInput({ ...base }))).toHaveProperty("version");
    expect(parseUpdateOrderInput({ ...base, version: 3 }).version).toBe(3);
  });

  it("transición: estado conocido, versión y origen PANEL/KITCHEN", () => {
    expect(parseTransitionInput({ to: "READY", version: 2 })).toEqual({ to: "READY", version: 2, reason: null, origin: "PANEL" });
    expect(parseTransitionInput({ to: "CANCELLED", version: 1, reason: " Sin stock ", origin: "KITCHEN" })).toMatchObject({ reason: "Sin stock", origin: "KITCHEN" });
    expect(fieldsOf(() => parseTransitionInput({ to: "LISTO", version: 1 }))).toHaveProperty("to");
    expect(fieldsOf(() => parseTransitionInput({ to: "READY", version: 1, origin: "BOT" }))).toHaveProperty("origin");
  });

  it("cobro: importe entero positivo en centavos", () => {
    expect(parsePaymentInput({ amountCents: 150000, paymentMethod: "CASH" })).toEqual({ amountCents: 150000, paymentMethod: "CASH", reference: "" });
    expect(fieldsOf(() => parsePaymentInput({ amountCents: 0, paymentMethod: "CASH" }))).toHaveProperty("amountCents");
    expect(fieldsOf(() => parsePaymentInput({ amountCents: 10.5, paymentMethod: "CASH" }))).toHaveProperty("amountCents");
    expect(fieldsOf(() => parsePaymentInput({ amountCents: -1, paymentMethod: "CASH" }))).toHaveProperty("amountCents");
  });
});
