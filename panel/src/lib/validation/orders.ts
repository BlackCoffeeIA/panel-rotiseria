import { isDeliveryType, isOrderStatus, ORDER_ORIGINS, type DeliveryType, type OrderOrigin, type OrderStatus } from "@/lib/orders/status";
import { MAX_ORDER_TOTAL_CENTS } from "@/lib/orders/pricing";
import { FieldValidator } from "@/lib/validation/fields";

export const MAX_ORDER_ITEMS = 50;
export const MAX_ITEM_QUANTITY = 99;
export const MAX_EXTRAS_PER_ITEM = 10;

export interface OrderItemInput {
  productId: number;
  variantId: number | null;
  quantity: number;
  extraIds: number[];
}

export interface OrderAddressInput {
  street: string;
  details: string;
  deliveryInstructions: string;
}

/**
 * Datos editables de un pedido. El cliente NUNCA envía precios: si los mandara, se ignoran
 * (este parser solo toma ids y cantidades).
 */
export interface OrderInput {
  deliveryType: DeliveryType;
  /** Dirección guardada del cliente (DELIVERY) … */
  addressId: number | null;
  /** … o una dirección escrita en el momento. */
  address: OrderAddressInput | null;
  /** Guardar la dirección escrita en la ficha del cliente. */
  saveAddress: boolean;
  zoneId: number | null;
  paymentMethod: string;
  kitchenNotes: string;
  items: OrderItemInput[];
}

export interface CreateOrderInput extends OrderInput {
  customerId: number;
  /** Crear y confirmar en un paso ("Guardar y confirmar"). */
  confirm: boolean;
}

function parseItems(v: FieldValidator): OrderItemInput[] {
  const raw = v.array("items", { max: MAX_ORDER_ITEMS, label: "Productos" });
  if (raw.length === 0) v.fail("items", "Agregá al menos un producto.");
  return raw.map((value, index) => {
    const item = v.nested(`items.${index}`, value);
    const extrasRaw = item.array("extraIds", { max: MAX_EXTRAS_PER_ITEM, label: "Extras" });
    const extraIds = extrasRaw.filter((id): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0);
    if (extraIds.length !== extrasRaw.length) item.fail("extraIds", "Extra inválido.");
    if (new Set(extraIds).size !== extraIds.length) item.fail("extraIds", "Un extra está repetido.");
    return {
      productId: item.id("productId", "El producto") ?? 0,
      variantId: item.id("variantId", "El tamaño", { optional: true }),
      quantity: item.integer("quantity", "La cantidad", { min: 1, max: MAX_ITEM_QUANTITY }),
      extraIds,
    };
  });
}

function parseOrderFields(v: FieldValidator, options: { requireAddress: boolean } = { requireAddress: true }): OrderInput {
  const deliveryTypeRaw = v.raw("deliveryType");
  if (!isDeliveryType(deliveryTypeRaw)) v.fail("deliveryType", "Elegí delivery o retiro en local.");
  const deliveryType: DeliveryType = isDeliveryType(deliveryTypeRaw) ? deliveryTypeRaw : "PICKUP";

  const paymentMethod = v.string("paymentMethod", { label: "El método de pago", max: 40 });
  if (paymentMethod && !/^[A-Z_]{2,40}$/.test(paymentMethod)) v.fail("paymentMethod", "Método de pago inválido.");

  let addressId: number | null = null;
  let address: OrderAddressInput | null = null;
  let zoneId: number | null = null;
  let saveAddress = false;
  if (deliveryType === "DELIVERY") {
    addressId = v.id("addressId", "La dirección", { optional: true });
    const rawAddress = v.raw("address");
    if (addressId === null) {
      if (rawAddress === undefined || rawAddress === null) {
        if (options.requireAddress) v.fail("address", "Elegí una dirección guardada o escribí una nueva.");
      } else {
        const a = v.nested("address", rawAddress);
        address = {
          street: a.string("street", { label: "La dirección", max: 150 }),
          details: a.string("details", { label: "Piso / depto", max: 100, optional: true }),
          deliveryInstructions: a.string("deliveryInstructions", { label: "Las indicaciones", max: 300, optional: true }),
        };
        saveAddress = v.boolean("saveAddress", false);
      }
    }
    // Obligatoria solo con las zonas encendidas: lo decide el servicio con la configuración vigente.
    zoneId = v.id("zoneId", "La zona de delivery", { optional: true });
  }

  return {
    deliveryType,
    addressId,
    address,
    saveAddress,
    zoneId,
    paymentMethod,
    kitchenNotes: v.string("kitchenNotes", { label: "Las notas", max: 500, optional: true }),
    items: parseItems(v),
  };
}

export function parseCreateOrderInput(body: unknown): CreateOrderInput {
  const v = FieldValidator.from(body);
  const customerId = v.id("customerId", "El cliente");
  const fields = parseOrderFields(v);
  const confirm = v.boolean("confirm", false);
  v.done();
  return { ...fields, customerId: customerId ?? 0, confirm };
}

/** Cotización: mismos datos que el alta, sin exigir cliente ni dirección (el envío depende solo de la zona). */
export function parseQuoteInput(body: unknown): OrderInput {
  const v = FieldValidator.from(body);
  const fields = parseOrderFields(v, { requireAddress: false });
  v.done();
  return fields;
}

/** Pedido del bot: la conversación identifica al cliente; el total esperado es el que el cliente vio en la cotización. */
export interface BotOrderInput {
  conversationId: number;
  /** Nombre que dio el cliente (solo se usa si hay que registrarlo). */
  customerName: string | null;
  order: OrderInput;
  expectedTotalCents: number;
}

export function parseBotOrderInput(body: unknown): BotOrderInput {
  const v = FieldValidator.from(body);
  const conversationId = v.id("conversationId", "La conversación");
  const customerName = v.string("customerName", { label: "El nombre", max: 80, optional: true });
  const expectedTotalCents = v.integer("expectedTotalCents", "El total esperado", { min: 0, max: MAX_ORDER_TOTAL_CENTS });
  const order = parseOrderFields(v.nested("order", v.raw("order")));
  v.done();
  return { conversationId: conversationId ?? 0, customerName: customerName.trim() || null, order, expectedTotalCents };
}

export function parseUpdateOrderInput(body: unknown): OrderInput & { version: number } {
  const v = FieldValidator.from(body);
  const fields = parseOrderFields(v);
  const version = v.id("version", "La versión");
  v.done();
  return { ...fields, version: version ?? 0 };
}

export interface TransitionInput {
  to: OrderStatus;
  version: number;
  reason: string | null;
  origin: OrderOrigin;
}

/** El origen lo informa la pantalla (Pedidos → PANEL, Cocina → KITCHEN); BOT/SYSTEM no se aceptan desde el panel. */
export function parseTransitionInput(body: unknown): TransitionInput {
  const v = FieldValidator.from(body);
  const to = v.raw("to");
  if (!isOrderStatus(to)) v.fail("to", "Estado inválido.");
  const version = v.id("version", "La versión");
  const reason = v.string("reason", { label: "El motivo", max: 300, optional: true });
  const originRaw = v.raw("origin") ?? "PANEL";
  const origin = originRaw === "PANEL" || originRaw === "KITCHEN" ? originRaw : null;
  if (!origin) v.fail("origin", `Origen inválido (${ORDER_ORIGINS.slice(0, 2).join(" o ")}).`);
  v.done();
  return { to: to as OrderStatus, version: version ?? 0, reason: reason || null, origin: origin ?? "PANEL" };
}

export interface PaymentInput {
  amountCents: number;
  paymentMethod: string;
  reference: string;
}

export function parsePaymentInput(body: unknown): PaymentInput {
  const v = FieldValidator.from(body);
  const amountCents = v.cents("amountCents", "El importe");
  if (amountCents === 0 && !v.hasErrors) v.fail("amountCents", "El importe debe ser mayor a cero.");
  const paymentMethod = v.string("paymentMethod", { label: "El método de pago", max: 40 });
  if (paymentMethod && !/^[A-Z_]{2,40}$/.test(paymentMethod)) v.fail("paymentMethod", "Método de pago inválido.");
  const input = {
    amountCents,
    paymentMethod,
    reference: v.string("reference", { label: "La referencia", max: 100, optional: true }),
  };
  v.done();
  return input;
}
