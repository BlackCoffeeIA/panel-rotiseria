import { randomInt } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { getPool } from "@/lib/db/pool";
import { getRedis } from "@/lib/redis/client";
import { listCustomers } from "@/lib/repositories/customers";
import { addAddress, createCustomer, getCustomer, removeAddress, updateAddress, updateCustomer } from "@/lib/services/customers";
import { parseCustomerInput } from "@/lib/validation/customers";
import { closeTestDb, createTestUser, INTEGRATION_ENABLED, testDb } from "./helpers";

const randomPhone = () => `11 ${randomInt(2000, 9999)}-${randomInt(1000, 9999)}`;

const address = (street: string, isDefault = false) => ({ label: "", street, details: "", deliveryInstructions: "", zoneId: null, isDefault });

describe.skipIf(!INTEGRATION_ENABLED)("clientes (integración)", () => {
  afterAll(async () => {
    await closeTestDb();
    await getPool().end();
    getRedis().disconnect();
  });

  it("crea un cliente con teléfono normalizado y evita duplicados por teléfono", async () => {
    const user = await createTestUser("ATTENTION");
    const phone = randomPhone();
    const id = await createCustomer(parseCustomerInput({ fullName: "María López", phone }), user.id);
    const customer = await getCustomer(id);
    expect(customer.phoneE164).toMatch(/^\+54911\d{8}$/);

    // El mismo número escrito de otra forma es el mismo cliente.
    const samePhone = `011 15 ${phone.slice(3)}`;
    await expect(createCustomer(parseCustomerInput({ fullName: "Otra", phone: samePhone }), user.id)).rejects.toMatchObject({
      code: "DUPLICATE",
      status: 409,
      details: { existingCustomerId: id },
    });
  });

  it("edición con control de versión y búsqueda por nombre o teléfono", async () => {
    const user = await createTestUser("ADMIN");
    const phone = randomPhone();
    const id = await createCustomer(parseCustomerInput({ fullName: `Juan Pérez ${randomInt(1e6)}`, phone }), user.id);
    const v1 = await getCustomer(id);
    const version = await updateCustomer(id, parseCustomerInput({ fullName: v1.fullName, phone, email: "juan@mail.com" }), v1.version, user.id);
    expect(version).toBe(2);
    await expect(updateCustomer(id, parseCustomerInput({ fullName: "Pisado", phone }), v1.version, user.id)).rejects.toMatchObject({ code: "VERSION_CONFLICT" });

    const byName = await listCustomers({ q: v1.fullName.split(" ").pop()!, limit: 10, offset: 0 });
    expect(byName.items.map((c) => c.id)).toContain(id);
    const digits = phone.replace(/\D/g, "").slice(-6);
    const byPhone = await listCustomers({ q: digits, limit: 10, offset: 0 });
    expect(byPhone.items.map((c) => c.id)).toContain(id);
  });

  it("direcciones: la primera es principal, siempre hay una sola principal", async () => {
    const user = await createTestUser("ATTENTION");
    const id = await createCustomer(parseCustomerInput({ fullName: "Cliente con direcciones", phone: randomPhone() }), user.id);

    const casa = await addAddress(id, address("Av. Siempre Viva 742"), user.id);
    expect((await getCustomer(id)).addresses).toMatchObject([{ id: casa, isDefault: true }]);

    const trabajo = await addAddress(id, address("Calle Falsa 123", true), user.id);
    let detail = await getCustomer(id);
    expect(detail.addresses.filter((a) => a.isDefault).map((a) => a.id)).toEqual([trabajo]);
    expect(detail.defaultAddress).toBe("Calle Falsa 123");

    // Desmarcar la principal promueve otra.
    await updateAddress(id, trabajo, address("Calle Falsa 123", false), user.id);
    detail = await getCustomer(id);
    expect(detail.addresses.filter((a) => a.isDefault)).toHaveLength(1);

    // Borrar la principal promueve la restante.
    const principal = detail.addresses.find((a) => a.isDefault)!;
    await removeAddress(id, principal.id, user.id);
    detail = await getCustomer(id);
    expect(detail.addresses).toHaveLength(1);
    expect(detail.addresses[0]!.isDefault).toBe(true);

    await expect(removeAddress(id, 99999999, user.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(addAddress(id, { ...address("X"), zoneId: 99999999 }, user.id)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("la aplicación no puede borrar clientes y la auditoría no guarda datos personales completos", async () => {
    await expect(testDb().query("DELETE FROM customers")).rejects.toMatchObject({ code: "42501" });
    const audit = await testDb().query<{ after_data: unknown }>("SELECT after_data FROM audit_log WHERE action = 'customer.create' ORDER BY id DESC LIMIT 1");
    expect(JSON.stringify(audit.rows[0]!.after_data)).not.toMatch(/\+549|López/);
  });
});
