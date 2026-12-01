// Cliente del canal interno bot → panel. Las reglas de pedidos (precios, disponibilidad, zonas) viven en
// el panel: el bot nunca calcula precios por su cuenta.

export interface PanelProduct {
  id: number;
  category: string;
  name: string;
  description: string;
  type: "SIMPLE" | "COMBO";
  available: boolean;
  /** null si el precio depende del tamaño. */
  priceCents: number | null;
  variants: { id: number; name: string; priceCents: number; available: boolean }[];
  extras: { id: number; name: string; priceCents: number }[];
  comboComponents: { name: string; variantName: string | null; quantity: number }[] | null;
}

export interface PanelContext {
  now: string;
  openNow: boolean;
  business: {
    name: string;
    address: string;
    minOrderCents: number;
    prepTimeMinutes: number;
    deliveryTimeMinutes: number;
    pickupEnabled: boolean;
    deliveryEnabled: boolean;
    /** Apagado: el delivery no pide zona y el envío es sin cargo (lo calcula el panel). */
    deliveryZonesEnabled: boolean;
  };
  hours: string[];
  zones: { id: number; name: string; feeCents: number; estimatedMinutes: number }[];
  paymentMethods: { code: string; name: string }[];
  /** Cuenta para transferir; null si no hay alias ni CBU (entonces TRANSFER no viene en paymentMethods). */
  transfer?: PanelTransferDetails | null;
  products: PanelProduct[];
}

export interface PanelTransferDetails {
  alias: string;
  cbu: string;
  holder: string;
  bank: string;
  note: string;
}

/** Datos de un pedido tal como los recibe el panel: solo ids y cantidades, nunca precios. */
export interface PanelOrderInput {
  deliveryType: "DELIVERY" | "PICKUP";
  zoneId?: number;
  address?: { street: string; details?: string; deliveryInstructions?: string };
  saveAddress?: boolean;
  paymentMethod: string;
  kitchenNotes?: string;
  items: { productId: number; variantId?: number; quantity: number; extraIds?: number[] }[];
}

export interface PanelQuote {
  items: { productName: string; variantName: string | null; quantity: number; unitPriceCents: number; extrasUnitCents: number; lineTotalCents: number; extras: string[] }[];
  subtotalCents: number;
  deliveryFeeCents: number;
  totalCents: number;
}

export interface PanelCustomerOrder {
  number: number;
  status: string;
  statusLabel: string;
  deliveryType: "DELIVERY" | "PICKUP";
  totalCents: number;
  createdAt: string;
}

/** Dirección guardada del cliente. `zoneId` es null si las zonas están apagadas o la zona ya no está activa. */
export interface PanelCustomerAddress {
  street: string;
  details: string;
  deliveryInstructions: string;
  zoneId: number | null;
  zoneName: string | null;
  isDefault: boolean;
}

/** Error de negocio devuelto por el panel (código estable + mensaje en español apto para el cliente). */
export class PanelError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = "PanelError";
  }
}

export interface PanelClient {
  context(): Promise<PanelContext>;
  quote(input: PanelOrderInput): Promise<PanelQuote>;
  createOrder(input: { conversationId: number; customerName: string | null; order: PanelOrderInput; expectedTotalCents: number }): Promise<{ id: number; number: number; totalCents: number; customerId: number }>;
  customerOrders(customerId: number): Promise<PanelCustomerOrder[]>;
  customerAddresses(customerId: number): Promise<PanelCustomerAddress[]>;
}

export class HttpPanelClient implements PanelClient {
  private cached: { at: number; value: PanelContext } | null = null;

  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly timeoutMs = 8_000,
    /** El menú se cachea unos segundos: los cambios de precio igual se validan al cotizar y al crear. */
    private readonly contextTtlMs = 30_000,
  ) {}

  private async call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { authorization: `Bearer ${this.token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new PanelError(503, "PANEL_UNAVAILABLE", `El panel no responde (${error instanceof Error ? error.name : "error"}).`);
    }
    const payload = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string; details?: { fields?: Record<string, string> } } } | null;
    if (!response.ok) {
      throw new PanelError(response.status, payload?.error?.code ?? "PANEL_ERROR", payload?.error?.message ?? `Error ${response.status} del panel.`, payload?.error?.details?.fields ?? {});
    }
    return payload as T;
  }

  async context(): Promise<PanelContext> {
    if (this.cached && Date.now() - this.cached.at < this.contextTtlMs) return this.cached.value;
    const value = await this.call<PanelContext>("GET", "/api/internal/bot/context");
    this.cached = { at: Date.now(), value };
    return value;
  }

  quote(input: PanelOrderInput) {
    return this.call<PanelQuote>("POST", "/api/internal/bot/quote", input);
  }

  createOrder(input: { conversationId: number; customerName: string | null; order: PanelOrderInput; expectedTotalCents: number }) {
    return this.call<{ id: number; number: number; totalCents: number; customerId: number }>("POST", "/api/internal/bot/orders", input);
  }

  async customerOrders(customerId: number) {
    return (await this.call<{ items: PanelCustomerOrder[] }>("GET", `/api/internal/bot/customers/${customerId}/orders`)).items;
  }

  async customerAddresses(customerId: number) {
    return (await this.call<{ items: PanelCustomerAddress[] }>("GET", `/api/internal/bot/customers/${customerId}/addresses`)).items;
  }
}
