import "server-only";
import type pg from "pg";
import { withTransaction } from "@/lib/db/pool";
import { AppError, Errors, isUniqueViolation } from "@/lib/errors";
import { insertAudit } from "@/lib/repositories/audit";
import {
  clearDefaultAddress,
  countAddresses,
  deleteAddressRow,
  findCustomerDetail,
  findCustomerIdByPhone,
  insertAddress,
  insertCustomer,
  lockCustomerVersion,
  promoteOldestAddress,
  touchCustomer,
  updateAddressRow,
  updateCustomerRow,
  zoneExists,
  type CustomerDetail,
} from "@/lib/repositories/customers";
import type { AddressInput, CustomerInput } from "@/lib/validation/customers";

async function duplicatePhoneError(phoneE164: string): Promise<AppError> {
  const existingId = await findCustomerIdByPhone(phoneE164);
  return new AppError("DUPLICATE", 409, "Ya existe un cliente con ese teléfono.", {
    fields: { phone: "Ya existe un cliente con ese teléfono." },
    existingCustomerId: existingId,
  });
}

// La auditoría guarda solo identificadores y campos cambiados, no los datos personales completos.
function changedFields(input: CustomerInput): string[] {
  return Object.entries(input)
    .filter(([, value]) => value !== null && value !== "")
    .map(([key]) => key);
}

export async function createCustomer(input: CustomerInput, actorId: number): Promise<number> {
  try {
    return await withTransaction(async (client) => {
      const id = await insertCustomer(input, client);
      await insertAudit({ actorUserId: actorId, action: "customer.create", entityType: "customer", entityId: id, after: { fields: changedFields(input) } }, client);
      return id;
    });
  } catch (error) {
    if (isUniqueViolation(error, "customers_phone_key")) throw await duplicatePhoneError(input.phoneE164);
    throw error;
  }
}

export async function updateCustomer(id: number, input: CustomerInput, version: number | null, actorId: number): Promise<number> {
  try {
    return await withTransaction(async (client) => {
      const current = await lockCustomerVersion(id, client);
      if (!current) throw Errors.notFound("El cliente no existe.");
      if (version === null || version !== current.version) throw Errors.versionConflict(current.version);
      const newVersion = await updateCustomerRow(id, input, client);
      await insertAudit(
        {
          actorUserId: actorId,
          action: "customer.update",
          entityType: "customer",
          entityId: id,
          after: { phoneChanged: current.phoneE164 !== input.phoneE164, version: newVersion },
        },
        client,
      );
      return newVersion;
    });
  } catch (error) {
    if (isUniqueViolation(error, "customers_phone_key")) throw await duplicatePhoneError(input.phoneE164);
    throw error;
  }
}

export async function getCustomer(id: number): Promise<CustomerDetail> {
  const customer = await findCustomerDetail(id);
  if (!customer) throw Errors.notFound("El cliente no existe.");
  return customer;
}

async function prepareAddress(customerId: number, input: AddressInput, client: pg.PoolClient): Promise<AddressInput> {
  if (!(await lockCustomerVersion(customerId, client))) throw Errors.notFound("El cliente no existe.");
  if (input.zoneId && !(await zoneExists(input.zoneId, client))) throw Errors.validation({ zoneId: "La zona no existe." });
  return input;
}

/** La primera dirección de un cliente queda como principal; marcar una como principal desmarca la anterior. */
export async function addAddress(customerId: number, input: AddressInput, actorId: number): Promise<number> {
  return withTransaction(async (client) => {
    await prepareAddress(customerId, input, client);
    const isFirst = (await countAddresses(customerId, client)) === 0;
    const isDefault = input.isDefault || isFirst;
    if (isDefault) await clearDefaultAddress(customerId, client);
    const id = await insertAddress(customerId, { ...input, isDefault }, client);
    await touchCustomer(customerId, client);
    await insertAudit({ actorUserId: actorId, action: "customer.address_add", entityType: "customer", entityId: customerId }, client);
    return id;
  });
}

export async function updateAddress(customerId: number, addressId: number, input: AddressInput, actorId: number): Promise<void> {
  await withTransaction(async (client) => {
    await prepareAddress(customerId, input, client);
    if (input.isDefault) await clearDefaultAddress(customerId, client);
    const updated = await updateAddressRow(customerId, addressId, input, client);
    if (!updated) throw Errors.notFound("La dirección no existe.");
    if (!input.isDefault && (await countAddresses(customerId, client)) > 0) {
      // Si se desmarcó la principal, nunca queda un cliente con direcciones y sin principal.
      const detail = await findCustomerDetail(customerId, client);
      if (detail && !detail.addresses.some((address) => address.isDefault)) await promoteOldestAddress(customerId, client);
    }
    await touchCustomer(customerId, client);
    await insertAudit({ actorUserId: actorId, action: "customer.address_update", entityType: "customer", entityId: customerId }, client);
  });
}

export async function removeAddress(customerId: number, addressId: number, actorId: number): Promise<void> {
  await withTransaction(async (client) => {
    if (!(await lockCustomerVersion(customerId, client))) throw Errors.notFound("El cliente no existe.");
    const wasDefault = await deleteAddressRow(customerId, addressId, client);
    if (wasDefault === null) throw Errors.notFound("La dirección no existe.");
    if (wasDefault) await promoteOldestAddress(customerId, client);
    await touchCustomer(customerId, client);
    await insertAudit({ actorUserId: actorId, action: "customer.address_remove", entityType: "customer", entityId: customerId }, client);
  });
}
