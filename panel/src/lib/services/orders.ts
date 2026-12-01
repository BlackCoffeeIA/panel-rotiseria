import "server-only";
import type pg from "pg";
import { can, type Role } from "@/lib/auth/permissions";
import { withTransaction } from "@/lib/db/pool";
import { AppError, Errors } from "@/lib/errors";
import { formatCents } from "@/lib/format";
import { calculateTotals, MAX_ORDER_TOTAL_CENTS } from "@/lib/orders/pricing";
import {
  checkTransition,
  EDITABLE_STATUSES,
  STATUS_LABELS,
  STATUS_TIMESTAMP_COLUMN,
  type OrderOrigin,
  type OrderStatus,
  type PaymentStatus,
} from "@/lib/orders/status";
import { insertAudit } from "@/lib/repositories/audit";
import { lockConversationForOrder, linkConversationToOrder } from "@/lib/repositories/chats";
import { clearDefaultAddress, countAddresses, findCustomerIdByPhone, hasAddressWithStreet, insertAddress, insertCustomer, makeDefaultAddressByStreet, touchCustomer } from "@/lib/repositories/customers";
import {
  applyPayment,
  deleteOrderItems,
  findActiveZone,
  findCustomerAddress,
  findCustomerForOrder,
  findOrderableProducts,
  findOrderDetail,
  getOrderRules,
  insertOrder,
  insertOrderItems,
  insertPayment,
  insertStatusHistory,
  isPaymentMethodEnabled,
  lockOrder,
  updateOrderRow,
  updateOrderStatus,
  type OrderDetail,
  type OrderItemRow,
  type OrderLockRow,
  type OrderRowInput,
} from "@/lib/repositories/orders";
import { insertOutboxEvent } from "@/lib/repositories/outbox";
import type { BotOrderInput, CreateOrderInput, OrderInput, PaymentInput, TransitionInput } from "@/lib/validation/orders";

export interface Actor {
  id: number;
  role: Role;
}

const orderConflict = (order: OrderLockRow) =>
  new AppError("VERSION_CONFLICT", 409, "El pedido fue modificado por otra persona. Se actualizó la información.", {
    currentVersion: order.version,
    currentStatus: order.status,
  });

// ─────────────── Resolución de precios y entrega desde la base ───────────────

interface ResolvedOrder {
  row: OrderRowInput;
  items: OrderItemRow[];
  /** Dirección escrita que hay que guardar en la ficha del cliente. */
  addressToSave: { street: string; details: string; deliveryInstructions: string; zoneId: number | null } | null;
}

/** Canal del pedido: por WhatsApp (bot) solo se venden productos visibles en WhatsApp. */
export type OrderChannel = "PANEL" | "WHATSAPP";

/**
 * Arma el pedido con precios y disponibilidad LEÍDOS DE LA BASE en esta transacción.
 * El cliente solo aporta ids y cantidades. `customerId` null = cotización sin cliente (no valida direcciones guardadas).
 */
async function resolveOrder(input: OrderInput, customerId: number | null, client: pg.PoolClient, channel: OrderChannel = "PANEL"): Promise<ResolvedOrder> {
  const fields: Record<string, string> = {};
  const rules = await getOrderRules(client);
  if (input.deliveryType === "DELIVERY" && !rules.deliveryEnabled) fields.deliveryType = "El delivery está deshabilitado en Configuración.";
  if (input.deliveryType === "PICKUP" && !rules.pickupEnabled) fields.deliveryType = "El retiro en local está deshabilitado en Configuración.";
  if (!(await isPaymentMethodEnabled(input.paymentMethod, client))) fields.paymentMethod = "El método de pago no está habilitado.";

  // Ítems: precio del tamaño elegido o precio base; extras del propio producto. Todo debe estar disponible.
  const products = await findOrderableProducts([...new Set(input.items.map((item) => item.productId))], client);
  const unavailable: string[] = [];
  const items: OrderItemRow[] = [];
  input.items.forEach((item, index) => {
    const key = `items.${index}`;
    const product = products.get(item.productId);
    if (!product || (channel === "WHATSAPP" && !product.isVisibleWhatsapp)) {
      fields[`${key}.productId`] = "El producto no existe.";
      return;
    }
    if (!product.isAvailable) {
      unavailable.push(product.name);
      fields[`${key}.productId`] = `“${product.name}” no está disponible.`;
      return;
    }
    let unitPriceCents = product.basePriceCents;
    let variantName: string | null = null;
    if (product.variants.length > 0) {
      const variant = product.variants.find((v) => v.id === item.variantId);
      if (!variant) {
        fields[`${key}.variantId`] = `Elegí un tamaño para “${product.name}”.`;
        return;
      }
      if (!variant.isAvailable) {
        unavailable.push(`${product.name} (${variant.name})`);
        fields[`${key}.variantId`] = `“${product.name} ${variant.name}” no está disponible.`;
        return;
      }
      unitPriceCents = variant.priceCents;
      variantName = variant.name;
    } else if (item.variantId !== null) {
      fields[`${key}.variantId`] = `“${product.name}” no tiene tamaños.`;
      return;
    }
    const extras: OrderItemRow["extras"] = [];
    for (const extraId of item.extraIds) {
      const extra = product.extras.find((e) => e.id === extraId);
      if (!extra) {
        fields[`${key}.extraIds`] = `Extra inválido para “${product.name}”.`;
        return;
      }
      if (!extra.isAvailable) {
        unavailable.push(`${extra.name} (extra)`);
        fields[`${key}.extraIds`] = `El extra “${extra.name}” no está disponible.`;
        return;
      }
      extras.push({ extraId: extra.id, name: extra.name, priceCents: extra.priceCents });
    }
    items.push({
      productId: product.id,
      variantId: product.variants.length > 0 ? item.variantId : null,
      productType: product.productType,
      productName: product.name,
      variantName,
      quantity: item.quantity,
      unitPriceCents,
      extrasUnitCents: 0,
      lineTotalCents: 0,
      comboComponents: product.productType === "COMBO" ? (product.comboComponents ?? []) : null,
      extras,
    });
  });

  // Entrega: el costo sale de la zona activa; con las zonas apagadas en Configuración el envío es sin cargo.
  // La dirección se copia (snapshot) al pedido.
  let deliveryFeeCents = 0;
  let zone: { id: number; name: string; feeCents: number } | null = null;
  let street: string | null = null;
  let details = "";
  let instructions = "";
  let addressToSave: ResolvedOrder["addressToSave"] = null;
  if (input.deliveryType === "DELIVERY") {
    if (rules.deliveryZonesEnabled) {
      zone = input.zoneId ? await findActiveZone(input.zoneId, client) : null;
      if (!zone) fields.zoneId = "Elegí una zona de delivery activa.";
      else deliveryFeeCents = zone.feeCents;
    }
    if (input.addressId !== null) {
      const saved = customerId === null ? null : await findCustomerAddress(customerId, input.addressId, client);
      if (customerId !== null && !saved) fields.addressId = "La dirección no pertenece al cliente.";
      if (saved) {
        street = saved.street;
        details = saved.details;
        instructions = saved.deliveryInstructions;
      }
    } else if (input.address) {
      street = input.address.street;
      details = input.address.details;
      instructions = input.address.deliveryInstructions;
      if (input.saveAddress && (zone || !rules.deliveryZonesEnabled)) addressToSave = { ...input.address, zoneId: zone?.id ?? null };
    }
  }

  if (unavailable.length > 0 && Object.keys(fields).every((field) => field.startsWith("items."))) {
    throw new AppError("PRODUCT_UNAVAILABLE", 422, `Sin disponibilidad: ${unavailable.join(", ")}.`, { fields });
  }
  if (Object.keys(fields).length > 0) throw Errors.validation(fields);

  const totals = calculateTotals(
    items.map((item) => ({ unitPriceCents: item.unitPriceCents, extrasCents: item.extras.map((e) => e.priceCents), quantity: item.quantity })),
    deliveryFeeCents,
  );
  totals.lines.forEach((line, index) => {
    items[index]!.extrasUnitCents = line.extrasUnitCents;
    items[index]!.lineTotalCents = line.lineTotalCents;
  });
  if (totals.totalCents > MAX_ORDER_TOTAL_CENTS) throw Errors.validation({ items: "El total del pedido supera el máximo permitido." });
  if (totals.subtotalCents < rules.minOrderCents) {
    throw new AppError("MIN_ORDER", 422, `El pedido mínimo es de ${formatCents(rules.minOrderCents)} (sin envío).`, {
      minOrderCents: rules.minOrderCents,
    });
  }

  return {
    row: {
      deliveryType: input.deliveryType,
      paymentMethod: input.paymentMethod,
      deliveryAddress: street,
      deliveryDetails: details,
      deliveryInstructions: instructions,
      deliveryZoneId: zone?.id ?? null,
      deliveryZoneName: zone?.name ?? null,
      kitchenNotes: input.kitchenNotes,
      subtotalCents: totals.subtotalCents,
      deliveryFeeCents: totals.deliveryFeeCents,
      totalCents: totals.totalCents,
    },
    items,
    addressToSave,
  };
}

/**
 * Guarda en la ficha del cliente la dirección escrita en el pedido (la primera queda como principal).
 * `makeDefault`: pedidos por WhatsApp: si el cliente da otra dirección, pasa a ser la principal,
 * que es la que el bot le ofrece la próxima vez; la anterior queda guardada.
 */
async function saveCustomerAddress(customerId: number, address: NonNullable<ResolvedOrder["addressToSave"]>, client: pg.PoolClient, makeDefault = false) {
  // Repetir un pedido a la misma dirección (por ejemplo, la guardada que ofrece el bot) no la duplica.
  if (await hasAddressWithStreet(customerId, address.street, client)) {
    if (makeDefault) {
      await makeDefaultAddressByStreet(customerId, address.street, client);
      await touchCustomer(customerId, client);
    }
    return;
  }
  const isDefault = makeDefault || (await countAddresses(customerId, client)) === 0;
  if (isDefault) await clearDefaultAddress(customerId, client);
  await insertAddress(customerId, { label: "", ...address, isDefault }, client);
  await touchCustomer(customerId, client);
}

// ─────────────── Cambio de estado (núcleo compartido) ───────────────

async function applyTransition(
  order: OrderLockRow,
  to: OrderStatus,
  actor: Actor,
  origin: OrderOrigin,
  reason: string | null,
  client: pg.PoolClient,
) {
  const result = await updateOrderStatus(order.id, to, STATUS_TIMESTAMP_COLUMN[to], reason, client);
  await insertStatusHistory({ orderId: order.id, fromStatus: order.status, toStatus: to, actorUserId: actor.id, origin, reason }, client);
  // Un pedido pasa por cada estado a lo sumo una vez (no hay retrocesos): la clave es idempotente.
  await insertOutboxEvent(
    {
      eventType: "order.status_changed",
      aggregateType: "order",
      aggregateId: order.id,
      idempotencyKey: `order:${order.id}:status:${to}`,
      payload: { orderId: order.id, number: order.number, from: order.status, to, deliveryType: order.deliveryType },
    },
    client,
  );
  return result;
}

// ──────────────────────────── Casos de uso ────────────────────────────

/** Cotización sin guardar: el formulario muestra el total calculado por el servidor. */
export async function quoteOrder(input: OrderInput, channel: OrderChannel = "PANEL") {
  return withTransaction(async (client) => {
    await client.query("SET TRANSACTION READ ONLY");
    const resolved = await resolveOrder(input, null, client, channel);
    return {
      items: resolved.items.map((item) => ({
        productName: item.productName,
        variantName: item.variantName,
        quantity: item.quantity,
        unitPriceCents: item.unitPriceCents,
        extrasUnitCents: item.extrasUnitCents,
        lineTotalCents: item.lineTotalCents,
        extras: item.extras.map((e) => e.name),
      })),
      subtotalCents: resolved.row.subtotalCents,
      deliveryFeeCents: resolved.row.deliveryFeeCents,
      totalCents: resolved.row.totalCents,
    };
  });
}

export async function createOrder(input: CreateOrderInput, actor: Actor): Promise<{ id: number; number: number; status: OrderStatus }> {
  return withTransaction(async (client) => {
    const customer = await findCustomerForOrder(input.customerId, client);
    if (!customer) throw Errors.validation({ customerId: "El cliente no existe." });
    const resolved = await resolveOrder(input, input.customerId, client);
    if (resolved.addressToSave) await saveCustomerAddress(input.customerId, resolved.addressToSave, client);

    const { id, number } = await insertOrder(
      { ...resolved.row, customerId: input.customerId, customerName: customer.fullName, customerPhone: customer.phoneE164, createdBy: actor.id, source: "PANEL" },
      client,
    );
    await insertOrderItems(id, resolved.items, client);
    await insertStatusHistory({ orderId: id, fromStatus: null, toStatus: "NEW", actorUserId: actor.id, origin: "PANEL", reason: null }, client);
    await insertOutboxEvent(
      {
        eventType: "order.created",
        aggregateType: "order",
        aggregateId: id,
        idempotencyKey: `order:${id}:created`,
        payload: { orderId: id, number, deliveryType: input.deliveryType, source: "PANEL" },
      },
      client,
    );

    if (!input.confirm) return { id, number, status: "NEW" as const };
    const order = await lockOrder(id, client);
    await applyTransition(order!, "CONFIRMED", actor, "PANEL", null, client);
    return { id, number, status: "CONFIRMED" as const };
  });
}

/**
 * Pedido armado por el bot de WhatsApp. Entra como NEW: una persona lo confirma en el panel.
 * - El cliente sale de la conversación (vinculado o por su número); si no existe y WhatsApp muestra el número, se crea
 *   con el nombre que dio. Con número oculto no se adivina: lo resuelve una persona.
 * - Los precios se vuelven a calcular acá; si no coinciden con la cotización que vio el cliente → 409 PRICE_CHANGED.
 */
export async function createBotOrder(input: BotOrderInput): Promise<{ id: number; number: number; totalCents: number; customerId: number }> {
  return withTransaction(async (client) => {
    const conversation = await lockConversationForOrder(input.conversationId, client);
    if (!conversation) throw Errors.notFound("La conversación no existe.");
    let customerId = conversation.customerId ?? (conversation.phoneE164 ? await findCustomerIdByPhone(conversation.phoneE164, client) : null);
    if (customerId === null) {
      if (!conversation.phoneE164) {
        throw new AppError("CUSTOMER_UNKNOWN", 422, "WhatsApp no muestra el número de este contacto: una persona tiene que vincular el cliente.");
      }
      if (!input.customerName) throw new AppError("CUSTOMER_NAME_REQUIRED", 422, "Falta el nombre del cliente para registrarlo.");
      customerId = await insertCustomer(
        { fullName: input.customerName, phoneE164: conversation.phoneE164, email: null, notes: "Registrado por el bot de WhatsApp." },
        client,
      );
      await insertAudit({ actorUserId: null, action: "customer.create", entityType: "customer", entityId: customerId, after: { source: "WHATSAPP_BOT" } }, client);
    }
    const customer = await findCustomerForOrder(customerId, client);
    if (!customer) throw Errors.notFound("El cliente no existe.");

    const resolved = await resolveOrder(input.order, customerId, client, "WHATSAPP");
    if (resolved.row.totalCents !== input.expectedTotalCents) {
      throw new AppError("PRICE_CHANGED", 409, "Los precios o la disponibilidad cambiaron desde la cotización.", { totalCents: resolved.row.totalCents });
    }
    if (resolved.addressToSave) await saveCustomerAddress(customerId, resolved.addressToSave, client, true);

    const { id, number } = await insertOrder(
      { ...resolved.row, customerId, customerName: customer.fullName, customerPhone: customer.phoneE164, createdBy: null, source: "WHATSAPP" },
      client,
    );
    await insertOrderItems(id, resolved.items, client);
    await insertStatusHistory({ orderId: id, fromStatus: null, toStatus: "NEW", actorUserId: null, origin: "BOT", reason: null }, client);
    await insertOutboxEvent(
      {
        eventType: "order.created",
        aggregateType: "order",
        aggregateId: id,
        idempotencyKey: `order:${id}:created`,
        payload: { orderId: id, number, deliveryType: input.order.deliveryType, source: "WHATSAPP" },
      },
      client,
    );
    await linkConversationToOrder(input.conversationId, customerId, id, client);
    return { id, number, totalCents: resolved.row.totalCents, customerId };
  });
}

/** Edición controlada: solo NEW/CONFIRMED, sin cobros registrados y con la versión vigente. */
export async function updateOrder(id: number, input: OrderInput, version: number, actor: Actor): Promise<number> {
  return withTransaction(async (client) => {
    const order = await lockOrder(id, client);
    if (!order) throw Errors.notFound("El pedido no existe.");
    if (order.version !== version) throw orderConflict(order);
    if (!EDITABLE_STATUSES.includes(order.status)) {
      throw new AppError("ORDER_NOT_EDITABLE", 422, `Un pedido ${STATUS_LABELS[order.status].toLowerCase()} ya no se puede editar.`);
    }
    if (order.paidCents > 0) {
      throw new AppError("ORDER_HAS_PAYMENTS", 422, "El pedido tiene cobros registrados y ya no se puede editar.");
    }
    const resolved = await resolveOrder(input, order.customerId, client);
    if (resolved.addressToSave) await saveCustomerAddress(order.customerId, resolved.addressToSave, client);
    await deleteOrderItems(id, client);
    await insertOrderItems(id, resolved.items, client);
    const newVersion = await updateOrderRow(id, resolved.row, client);
    await insertAudit(
      {
        actorUserId: actor.id,
        action: "order.update",
        entityType: "order",
        entityId: id,
        before: { totalCents: order.totalCents, version: order.version },
        after: { totalCents: resolved.row.totalCents, version: newVersion },
      },
      client,
    );
    await insertOutboxEvent(
      {
        eventType: "order.updated",
        aggregateType: "order",
        aggregateId: id,
        idempotencyKey: `order:${id}:updated:v${newVersion}`,
        payload: { orderId: id, number: order.number, version: newVersion },
      },
      client,
    );
    return newVersion;
  });
}

export interface TransitionResult {
  changed: boolean;
  order: { id: number; status: OrderStatus; version: number };
}

/**
 * Cambio de estado validado en servidor. Pedir el estado que ya tiene (doble toque, reintento de red)
 * responde éxito sin escribir historial ni eventos (`changed: false`).
 */
export async function transitionOrder(id: number, input: TransitionInput, actor: Actor): Promise<TransitionResult> {
  return withTransaction(async (client) => {
    const order = await lockOrder(id, client);
    if (!order) throw Errors.notFound("El pedido no existe.");
    if (order.status === input.to) return { changed: false, order: { id, status: order.status, version: order.version } };
    if (order.version !== input.version) throw orderConflict(order);

    const check = checkTransition(order, input.to, (permission) => can(actor.role, permission), input.reason);
    if (!check.ok) {
      if (check.reason === "FORBIDDEN") throw Errors.forbidden();
      if (check.reason === "REASON_REQUIRED") throw Errors.validation({ reason: "Indicá el motivo de la cancelación." });
      throw new AppError(
        "INVALID_TRANSITION",
        422,
        `No se puede pasar de “${STATUS_LABELS[order.status]}” a “${STATUS_LABELS[input.to]}”.`,
        { currentStatus: order.status, currentVersion: order.version },
      );
    }
    // Cocina siempre queda registrada como origen KITCHEN, aunque la pantalla informe otro.
    const origin: OrderOrigin = actor.role === "KITCHEN" ? "KITCHEN" : input.origin;
    const { version } = await applyTransition(order, input.to, actor, origin, input.to === "CANCELLED" ? input.reason : null, client);
    return { changed: true, order: { id, status: input.to, version } };
  });
}

/** Registra un cobro. El pedido pasa a PAID cuando lo cobrado alcanza el total. */
export async function recordPayment(
  id: number,
  input: PaymentInput,
  actorId: number,
): Promise<{ paymentId: number; paidCents: number; paymentStatus: PaymentStatus }> {
  return withTransaction(async (client) => {
    const order = await lockOrder(id, client);
    if (!order) throw Errors.notFound("El pedido no existe.");
    if (order.status === "CANCELLED") throw new AppError("ORDER_CANCELLED", 422, "No se pueden registrar cobros en un pedido cancelado.");
    const balance = order.totalCents - order.paidCents;
    if (balance <= 0) throw new AppError("ALREADY_PAID", 422, "El pedido ya está pagado.");
    if (input.amountCents > balance) throw Errors.validation({ amountCents: `El importe supera el saldo pendiente (${formatCents(balance)}).` });
    if (!(await isPaymentMethodEnabled(input.paymentMethod, client))) throw Errors.validation({ paymentMethod: "El método de pago no está habilitado." });

    const paymentId = await insertPayment(
      { orderId: id, amountCents: input.amountCents, paymentMethod: input.paymentMethod, reference: input.reference, recordedBy: actorId },
      client,
    );
    const result = await applyPayment(id, input.amountCents, client);
    await insertOutboxEvent(
      {
        eventType: "order.payment_recorded",
        aggregateType: "order",
        aggregateId: id,
        idempotencyKey: `order:${id}:payment:${paymentId}`,
        payload: { orderId: id, number: order.number, paymentId, paymentStatus: result.paymentStatus },
      },
      client,
    );
    return { paymentId, ...result };
  });
}

export async function getOrder(id: number): Promise<OrderDetail> {
  const order = await findOrderDetail(id);
  if (!order) throw Errors.notFound("El pedido no existe.");
  return order;
}
