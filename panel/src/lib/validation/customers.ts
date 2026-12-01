import { normalizePhone } from "@/lib/phone";
import { FieldValidator } from "@/lib/validation/fields";

export interface CustomerInput {
  fullName: string;
  phoneE164: string;
  email: string | null;
  notes: string;
}

export interface AddressInput {
  label: string;
  street: string;
  details: string;
  deliveryInstructions: string;
  zoneId: number | null;
  isDefault: boolean;
}

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Valida un cliente. El teléfono se normaliza a E.164 (ver lib/phone.ts). */
export function parseCustomerInput(body: unknown): CustomerInput & { version: number | null } {
  const v = FieldValidator.from(body);
  const fullName = v.string("fullName", { label: "El nombre", max: 100 });
  const phoneRaw = v.string("phone", { label: "El teléfono", max: 30 });
  const phoneE164 = phoneRaw ? normalizePhone(phoneRaw) : null;
  if (phoneRaw && !phoneE164) v.fail("phone", "Teléfono inválido. Ejemplo: 11 2345-6789.");

  const emailRaw = v.string("email", { label: "El email", max: 120, optional: true });
  if (emailRaw && !EMAIL_PATTERN.test(emailRaw)) v.fail("email", "Email inválido.");

  const input = {
    fullName,
    phoneE164: phoneE164 ?? "",
    email: emailRaw ? emailRaw.toLowerCase() : null,
    notes: v.string("notes", { label: "Las notas", max: 500, optional: true }),
    version: v.id("version", "La versión", { optional: true }),
  };
  v.done();
  return input;
}

export function parseAddressInput(body: unknown): AddressInput {
  const v = FieldValidator.from(body);
  const input = {
    label: v.string("label", { label: "La etiqueta", max: 40, optional: true }),
    street: v.string("street", { label: "La dirección", max: 150 }),
    details: v.string("details", { label: "Piso / depto", max: 100, optional: true }),
    deliveryInstructions: v.string("deliveryInstructions", { label: "Las indicaciones", max: 300, optional: true }),
    zoneId: v.id("zoneId", "La zona", { optional: true }),
    isDefault: v.boolean("isDefault", false),
  };
  v.done();
  return input;
}
