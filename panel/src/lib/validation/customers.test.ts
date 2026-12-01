import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import { parseAddressInput, parseCustomerInput } from "@/lib/validation/customers";

function fieldsOf(fn: () => unknown): Record<string, string> {
  try {
    fn();
  } catch (error) {
    return ((error as AppError).details?.fields ?? {}) as Record<string, string>;
  }
  throw new Error("se esperaba un error de validación");
}

describe("validación de clientes", () => {
  it("normaliza el teléfono y el email", () => {
    expect(parseCustomerInput({ fullName: " María López ", phone: "11 3456-7890", email: "Maria@Mail.com" })).toEqual({
      fullName: "María López",
      phoneE164: "+5491134567890",
      email: "maria@mail.com",
      notes: "",
      version: null,
    });
  });

  it("rechaza teléfono, email y nombre inválidos", () => {
    const fields = fieldsOf(() => parseCustomerInput({ fullName: "", phone: "123", email: "no-es-email" }));
    expect(Object.keys(fields).sort()).toEqual(["email", "fullName", "phone"]);
  });

  it("valida direcciones", () => {
    expect(parseAddressInput({ street: "Av. Rivadavia 1250", zoneId: 3, isDefault: true })).toMatchObject({ street: "Av. Rivadavia 1250", zoneId: 3, isDefault: true, details: "" });
    expect(fieldsOf(() => parseAddressInput({ street: "" }))).toHaveProperty("street");
    expect(fieldsOf(() => parseAddressInput({ street: "x", zoneId: -1 }))).toHaveProperty("zoneId");
  });
});
