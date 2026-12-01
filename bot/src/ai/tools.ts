// Herramientas que la IA puede usar. Acotadas y validadas acá: el modelo nunca toca la base, no fija precios y no
// crea pedidos sin una cotización que el cliente vio y respondió.
import { withTransaction } from "../db.js";
import { findOpenQuote, insertQuote, quoteAnswers, setQuoteStatus, type AiConversation } from "../repositories/ai.js";
import { findTemplate } from "../repositories/orders.js";
import { log } from "../log.js";
import { isAffirmative, LARGE_ORDER_PIZZAS, paymentChosen, resolvePaymentCode } from "./guards.js";
import type { ToolDefinition } from "./model.js";
import { formatCents } from "./money.js";
import { PanelError, type PanelClient, type PanelContext, type PanelOrderInput, type PanelQuote, type PanelTransferDetails } from "./panel-client.js";

/** Minutos de validez de una cotización. */
export const QUOTE_TTL_MINUTES = 15;

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "ver_menu",
    description: "Productos del menú con precios, tamaños, extras y disponibilidad. Usala para cualquier pregunta sobre productos o precios.",
    parameters: {
      type: "object",
      properties: {
        busqueda: { type: "string", description: "Texto a buscar en nombre, categoría o descripción (opcional)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "info_negocio",
    description: "Dirección, horarios, si está abierto, zonas y costo de delivery, medios de pago, pedido mínimo y tiempos estimados.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "cotizar_pedido",
    description:
      "Calcula el pedido con precios reales del sistema y devuelve el resumen que hay que mostrarle al cliente para que lo confirme. No registra el pedido.",
    parameters: {
      type: "object",
      properties: {
        items: {
          type: "array",
          minItems: 1,
          maxItems: 30,
          items: {
            type: "object",
            properties: {
              productId: { type: "integer" },
              variantId: { type: "integer", description: "Id del tamaño, obligatorio si el producto tiene tamaños." },
              quantity: {
                type: "integer",
                minimum: 1,
                maximum: 99,
                description: "Cantidad de ESE tamaño. \"Media docena\" = 6 del tamaño Unidad (o el más chico); \"una docena\" = 1 del tamaño Docena.",
              },
              extraIds: { type: "array", items: { type: "integer" } },
            },
            required: ["productId", "quantity"],
            additionalProperties: false,
          },
        },
        deliveryType: { type: "string", enum: ["PICKUP", "DELIVERY"] },
        zoneId: { type: "integer", description: "Zona de delivery (obligatoria para DELIVERY si info_negocio trae zonasDelivery)." },
        address: {
          type: "object",
          description: "Dirección de entrega (obligatoria para DELIVERY).",
          properties: { street: { type: "string" }, details: { type: "string" }, instructions: { type: "string" } },
          required: ["street"],
          additionalProperties: false,
        },
        paymentMethod: { type: "string", description: "Código del medio de pago de info_negocio (p. ej. CASH). También se acepta el nombre." },
        notes: { type: "string", description: "Aclaraciones para la cocina (opcional)." },
      },
      required: ["items", "deliveryType", "paymentMethod"],
      additionalProperties: false,
    },
  },
  {
    name: "confirmar_pedido",
    description:
      "Registra el pedido de la última cotización mostrada al cliente, SOLO después de que la confirmó explícitamente (\"sí\", \"confirmo\", \"dale\"). No vuelvas a cotizar para confirmar. El local lo revisa y confirma.",
    parameters: {
      type: "object",
      properties: {
        customerName: { type: "string", description: "Nombre y apellido del cliente si todavía no está registrado." },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: "direcciones_guardadas",
    description:
      "Direcciones de entrega que el cliente de esta conversación ya tiene guardadas (de pedidos anteriores o cargadas por el local). Usala cuando pida delivery o pregunte si tenemos su dirección.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "estado_pedido",
    description: "Estado de los últimos pedidos del cliente de esta conversación.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "derivar_a_humano",
    description: "Pasa la conversación a una persona del local. La IA deja de responder en este chat.",
    parameters: {
      type: "object",
      properties: { motivo: { type: "string", description: "Motivo breve (para el personal del local)." } },
      required: ["motivo"],
      additionalProperties: false,
    },
  },
];

const DELIVERY_LABEL = { PICKUP: "Retiro en el local", DELIVERY: "Delivery" } as const;

const normalize = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Palabras que no ayudan a encontrar un producto. */
const STOPWORDS = new Set(["de", "del", "con", "sin", "y", "e", "o", "la", "las", "el", "los", "un", "una", "unos", "unas", "para", "por", "que", "hay", "tienen", "tenes", "quiero", "queria", "dame", "mandame", "porfa", "favor", "media", "medio", "docena", "grande", "mediana", "chica", "porcion", "unidad"]);
/** Formas en que los clientes escriben los productos (prueba real: "muzza", "pisa", "empanadas"). */
const SYNONYMS: Record<string, string> = { muza: "muzzarella", muzza: "muzzarella", musa: "muzzarella", mozzarella: "muzzarella", muzarela: "muzzarella", pisa: "pizza", pizzas: "pizza", pisas: "pizza", piza: "pizza", empa: "empanada", empas: "empanada", mila: "milanesa", milas: "milanesa", sanguche: "sanguche", sandwich: "sanguche", sanguchito: "sanguche", gaseosa: "gaseosa", fugaza: "fugazza", napo: "napolitana" };

/** Singular aproximado: "empanadas" → "empanada", "pizzas" → "pizza". */
const stem = (word: string) => (word.length > 4 && word.endsWith("es") && !word.endsWith("tes") ? word.slice(0, -2) : word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word);

/** A lo sumo una letra de diferencia (errores de tipeo: "napolitna"). */
function closeEnough(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 5) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

const searchWords = (text: string) =>
  normalize(text)
    .split(/[^a-z0-9ñ]+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w))
    .map((w) => stem(SYNONYMS[w] ?? w));

/**
 * Productos que coinciden con lo que escribió el cliente, de más a menos coincidencias. Busca por palabras (no por
 * la frase exacta), en nombre, categoría, descripción y extras, tolerando plurales, abreviaturas y un error de tipeo.
 * Prueba real (2026-10-21): "muzza con jamon" y "pisa napolitana" no encontraban nada y el bot decía "no tenemos".
 */
export function searchProducts(products: PanelContext["products"], search: string): PanelContext["products"] {
  const wanted = searchWords(search);
  if (wanted.length === 0) return products;
  const scored = products.map((product) => {
    const words = searchWords([product.name, product.category, product.description, ...product.extras.map((e) => e.name)].join(" "));
    const score = wanted.filter((w) => words.some((p) => p === w || (w.length >= 4 && p.startsWith(w)) || (p.length >= 4 && w.startsWith(p)) || closeEnough(w, p))).length;
    return { product, score };
  });
  return scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).map((s) => s.product);
}

/** Misma dirección sin importar mayúsculas, acentos ni signos ("San Martín 450" ≠ "San Martín 4500"). */
export function sameAddress(a: string, b: string): boolean {
  const clean = (text: string) => normalize(text).replace(/\[demo\]/g, " ").replace(/[^a-z0-9ñ]+/g, " ").trim();
  const [x, y] = [clean(a), clean(b)];
  return x.length > 0 && y.length > 0 && (x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `));
}

const WEEK = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

/** Horario de cada día de la semana ("09:00 a 00:00", "12:00 a 15:00 y 19:00 a 00:00" o "cerrado"). */
export function dayHours(hours: string[]): Map<string, string> {
  return new Map(WEEK.map((day) => {
    const shifts = hours.filter((h) => h.startsWith(`${day}:`)).map((h) => h.slice(day.length + 1).trim());
    return [day, shifts.length ? shifts.join(" y ") : "cerrado"];
  }));
}

/**
 * Semana agrupada para leer de un vistazo: "Lunes a jueves: 09:00 a 00:00; Viernes: 09:00 a 01:00; Sábado y domingo:
 * cerrado". Prueba real: al resumir la lista día por día, el modelo se comía días.
 */
export function weekSchedule(hours: string[]): string {
  const byDay = [...dayHours(hours)];
  const groups: { days: string[]; value: string }[] = [];
  for (const [day, value] of byDay) {
    const last = groups.at(-1);
    if (last && last.value === value) last.days.push(day);
    else groups.push({ days: [day], value });
  }
  return groups
    .map(({ days, value }) => {
      const label = days.length === 1 ? days[0]! : days.length === 2 ? `${days[0]} y ${days[1]!.toLowerCase()}` : `${days[0]} a ${days.at(-1)!.toLowerCase()}`;
      return `${label}: ${value}`;
    })
    .join("; ");
}


/** Precio para la lista: único, o por tamaño ("Chica $ 8.000 / Grande $ 11.000"). Solo lo disponible. */
function priceLabel(product: PanelContext["products"][number]): string | null {
  if (product.priceCents !== null) return formatCents(product.priceCents);
  const sizes = product.variants.filter((v) => v.available);
  return sizes.length ? sizes.map((v) => `${v.name} ${formatCents(v.priceCents)}`).join(" / ") : null;
}

/**
 * Menú listo para enviar, ordenado por categoría (lista ordenada, directa, con precios).
 * Lo arma el sistema para que el formato y los precios no dependan del modelo. Solo productos disponibles.
 */
export function menuText(products: PanelContext["products"]): string {
  const groups = new Map<string, string[]>();
  for (const product of products) {
    const price = product.available ? priceLabel(product) : null;
    if (!price) continue;
    const lines = groups.get(product.category) ?? [];
    lines.push(`• ${product.name}: ${price}`);
    groups.set(product.category, lines);
  }
  return [...groups].map(([category, lines]) => `*${category}*\n${lines.join("\n")}`).join("\n\n");
}

/**
 * Menú para las instrucciones de la IA: como el del cliente, más los extras y, en su categoría, lo que hoy no hay.
 * Prueba real (2026-10-21): con "sin stock" en una lista aparte, dijo que no había milanesa (sí había).
 */
export function promptMenu(products: PanelContext["products"]): string {
  const groups = new Map<string, string[]>();
  for (const product of products) {
    const price = product.available ? priceLabel(product) : null;
    const lines = groups.get(product.category) ?? [];
    if (!price) lines.push(`• ${product.name}: SIN STOCK HOY (no se puede pedir)`);
    else {
      lines.push(`• ${product.name}: ${price}`);
      if (product.extras.length) lines.push(`  Extras: ${product.extras.map((e) => `${e.name} ${formatCents(e.priceCents)}`).join(", ")}`);
    }
    groups.set(product.category, lines);
  }
  return [...groups].map(([category, lines]) => `*${category}*\n${lines.join("\n")}`).join("\n\n");
}

/** Resumen armado por el sistema (no por el modelo): es lo que el cliente confirma. */
export function quoteSummary(quote: PanelQuote, order: PanelOrderInput, context: PanelContext): string {
  const lines = quote.items.map((item) => {
    const name = [item.productName, item.variantName ? `(${item.variantName})` : null, item.extras.length ? `+ ${item.extras.join(", ")}` : null]
      .filter(Boolean)
      .join(" ");
    return `• ${item.quantity} x ${name}: ${formatCents(item.lineTotalCents)}`;
  });
  const zone = context.zones.find((z) => z.id === order.zoneId);
  const payment = context.paymentMethods.find((m) => m.code === order.paymentMethod)?.name ?? order.paymentMethod;
  const delivery = order.deliveryType === "DELIVERY" ? `Delivery a ${order.address?.street ?? ""}${order.address?.details ? ` (${order.address.details})` : ""}` : DELIVERY_LABEL.PICKUP;
  return [
    "🧾 *Resumen del pedido*",
    "",
    ...lines,
    "",
    `Subtotal: ${formatCents(quote.subtotalCents)}`,
    ...(order.deliveryType === "DELIVERY"
      ? [quote.deliveryFeeCents > 0 ? `Envío${zone ? ` (${zone.name})` : ""}: ${formatCents(quote.deliveryFeeCents)}` : "Envío: sin cargo"]
      : []),
    `*Total: ${formatCents(quote.totalCents)}*`,
    "",
    `Entrega: ${delivery}`,
    `Pago: ${payment}`,
    ...(order.kitchenNotes ? [`Aclaraciones: ${order.kitchenNotes}`] : []),
  ].join("\n");
}

const isInt = (value: unknown, min = 1, max = Number.MAX_SAFE_INTEGER): value is number => Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;
const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/**
 * Pista para "media docena" en productos que se venden por unidad y por docena. Prueba real (2026-10-21): el modelo
 * cotizó 6 docenas y, con la regla en las instrucciones, 1 docena. La pista va junto a los ids, donde decide.
 */
function halfDozenHint(product: PanelContext["products"][number]) {
  const unit = product.variants.find((v) => v.available && /unidad/i.test(v.name));
  const dozen = product.variants.find((v) => v.available && /docena/i.test(v.name));
  if (!unit || !dozen) return {};
  return {
    comoPedir: `Docenas = variantId ${dozen.id} x cantidad de docenas (1 docena = x 1; 4 docenas = x 4). Media docena = variantId ${unit.id} x 6 (NO es docena). Otras cantidades sueltas = variantId ${unit.id} x cantidad.`,
  };
}

/**
 * Mensaje al cliente cuando el pedido quedó registrado. Lo arma el sistema: "Total a
 * pagar" y avisar cuándo sale el delivery en vez de "el local lo revisa y lo confirma en breve". Solo promete el aviso
 * si la plantilla de ese aviso está activada.
 */
export function orderConfirmedMessage(order: {
  number: number;
  totalText: string;
  deliveryType: "DELIVERY" | "PICKUP";
  willNotify: boolean;
  /** Paga con transferencia: van los datos de la cuenta. */
  transfer?: PanelTransferDetails | null;
}): string {
  const next =
    order.deliveryType === "DELIVERY"
      ? order.willNotify
        ? "Te avisamos cuando salga el delivery. 🛵"
        : "Lo preparamos y sale con el delivery. 🛵"
      : order.willNotify
        ? "Te avisamos cuando esté listo para retirar. 🍕"
        : "Te esperamos en el local para retirarlo. 🍕";
  const transfer = order.transfer ? ["", ...transferLines(order.transfer)] : [];
  return [
    "¡Perfecto! Tu pedido quedó registrado. ✅",
    "",
    `Número de pedido: *${order.number}*`,
    `Total a pagar: *${order.totalText}*`,
    ...transfer,
    "",
    next,
    "¡Gracias por tu compra! 😊",
  ].join("\n");
}

/** Datos para transferir, copiados de Configuración (nunca del modelo). */
export function transferLines(transfer: PanelTransferDetails): string[] {
  return [
    "💳 *Datos para la transferencia*",
    transfer.alias ? `Alias: *${transfer.alias}*` : "",
    transfer.cbu ? `CBU / CVU: *${transfer.cbu}*` : "",
    transfer.holder ? `Titular: ${transfer.holder}` : "",
    transfer.bank ? `Banco: ${transfer.bank}` : "",
    transfer.note,
  ].filter(Boolean);
}

/** Convierte los argumentos del modelo al formato del panel, o devuelve un error para que el modelo corrija. */
export function parseOrderArgs(args: Record<string, unknown>): PanelOrderInput | string {
  if (!Array.isArray(args.items) || args.items.length === 0 || args.items.length > 30) return "Indicá entre 1 y 30 productos.";
  const items: PanelOrderInput["items"] = [];
  for (const raw of args.items as Record<string, unknown>[]) {
    if (!raw || !isInt(raw.productId) || !isInt(raw.quantity, 1, 99)) return "Cada producto necesita productId y una cantidad entre 1 y 99.";
    if (raw.variantId !== undefined && raw.variantId !== null && !isInt(raw.variantId)) return "variantId inválido.";
    const extraIds = Array.isArray(raw.extraIds) ? raw.extraIds : [];
    if (!extraIds.every((id) => isInt(id)) || extraIds.length > 10) return "extraIds inválidos.";
    items.push({ productId: raw.productId, quantity: raw.quantity, ...(isInt(raw.variantId) ? { variantId: raw.variantId } : {}), ...(extraIds.length ? { extraIds: [...new Set(extraIds as number[])] } : {}) });
  }
  if (args.deliveryType !== "PICKUP" && args.deliveryType !== "DELIVERY") return "deliveryType debe ser PICKUP o DELIVERY.";
  const paymentMethod = text(args.paymentMethod, 40).toUpperCase();
  if (!/^[A-Z_]{2,40}$/.test(paymentMethod)) return "paymentMethod debe ser un código de info_negocio.";
  const order: PanelOrderInput = { deliveryType: args.deliveryType, paymentMethod, items };
  const notes = text(args.notes, 300);
  if (notes) order.kitchenNotes = notes;
  if (args.deliveryType === "DELIVERY") {
    // Si hace falta zona (zonas encendidas) lo valida el panel y devuelve el error para que el modelo corrija.
    if (args.zoneId !== undefined && args.zoneId !== null && !isInt(args.zoneId)) return "zoneId inválido (usá uno de info_negocio).";
    const address = (args.address ?? {}) as Record<string, unknown>;
    let street = text(address.street, 150);
    let details = text(address.details, 100);
    // Prueba real: el modelo separó "Mitre 100" en calle "Mitre" y detalle "100".
    if (!/\d/.test(street) && /^\d+[a-z]?$/i.test(details)) [street, details] = [`${street} ${details}`, ""];
    // Prueba real (gpt-4.1-mini): cotizó con la dirección "esperando dirección" antes de que el cliente la diera.
    if (street.length < 3 || !/\d/.test(street)) return "Para delivery hace falta la dirección del cliente con calle y número: pedísela antes de cotizar.";
    if (isInt(args.zoneId)) order.zoneId = args.zoneId;
    order.address = { street, details, deliveryInstructions: text(address.instructions, 300) };
    order.saveAddress = true;
  }
  return order;
}

export interface ToolRunState {
  /** La IA pidió derivar (o una herramienta lo exige). */
  handoffReason: string | null;
  /** Cotización creada en esta ejecución (el resumen debe llegar al cliente). */
  quote: { id: number; summary: string; totalText: string } | null;
  orderNumber: number | null;
  /** Mensaje de pedido registrado (lo manda el sistema en lugar del texto del modelo). */
  confirmation: string | null;
  /** Se usó ver_menu en esta respuesta (los ids para cotizar salen de ahí, no del historial). */
  menuSeen: boolean;
  /** Se consultó el estado de los pedidos del cliente en esta respuesta. */
  statusChecked: boolean;
}

/** Ejecuta herramientas para una conversación. Devuelve siempre JSON (los errores también, para que el modelo corrija). */
export class ToolExecutor {
  readonly state: ToolRunState = { handoffReason: null, quote: null, orderNumber: null, confirmation: null, menuSeen: false, statusChecked: false };

  constructor(
    private readonly conversation: AiConversation,
    private readonly panel: PanelClient,
    private readonly context: PanelContext,
    /** Mensajes recientes del cliente (para saber qué medio de pago eligió). */
    private readonly customerTexts: string[] = [],
  ) {}

  async run(name: string, rawArgs: string): Promise<string> {
    const output = await this.execute(name, rawArgs);
    // Los errores de herramientas se registran (sin datos personales) para entender respuestas raras del modelo.
    if (output.startsWith('{"error"')) log.info({ conversationId: this.conversation.id, tool: name, error: output.slice(10, 180) }, "herramienta de la IA devolvió un error");
    return output;
  }

  private async execute(name: string, rawArgs: string): Promise<string> {
    let args: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(rawArgs || "{}");
      args = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return JSON.stringify({ error: "Argumentos inválidos (JSON)." });
    }
    try {
      switch (name) {
        case "ver_menu":
          this.state.menuSeen = true;
          return JSON.stringify(this.menu(text(args.busqueda, 60)));
        case "info_negocio":
          return JSON.stringify(this.businessInfo());
        case "cotizar_pedido":
          return JSON.stringify(await this.quote(args));
        case "confirmar_pedido":
          return JSON.stringify(await this.confirm(args));
        case "estado_pedido":
          return JSON.stringify(await this.orderStatus());
        case "direcciones_guardadas":
          return JSON.stringify(await this.savedAddresses());
        case "derivar_a_humano":
          this.state.handoffReason = text(args.motivo, 150) || "La IA derivó la conversación.";
          return JSON.stringify({ ok: true, mensaje: "Despedite brevemente: una persona del local va a continuar la conversación." });
        default:
          return JSON.stringify({ error: `Herramienta desconocida: ${name}` });
      }
    } catch (error) {
      if (error instanceof PanelError) return JSON.stringify({ error: error.message, ...(Object.keys(error.fields).length ? { detalles: error.fields } : {}) });
      throw error;
    }
  }

  private menu(search: string) {
    const found = searchProducts(this.context.products, search);
    // Sin coincidencias se muestra el menú completo: el modelo decide con todo a la vista en vez de decir "no hay".
    const products = found.length ? found : this.context.products;
    return {
      texto: menuText(products) || "No hay productos disponibles que coincidan.",
      productos: products.slice(0, 40).map((p) => ({
        id: p.id,
        nombre: p.name,
        categoria: p.category,
        ...(p.description ? { descripcion: p.description.slice(0, 160) } : {}),
        disponible: p.available,
        ...(p.priceCents !== null ? { precio: formatCents(p.priceCents) } : {}),
        ...(p.variants.length
          ? { tamanos: p.variants.map((v) => ({ variantId: v.id, nombre: v.name, precio: formatCents(v.priceCents), disponible: v.available })) }
          : {}),
        ...(p.extras.length ? { extras: p.extras.map((e) => ({ extraId: e.id, nombre: e.name, precio: formatCents(e.priceCents) })) } : {}),
        ...halfDozenHint(p),
        ...(p.comboComponents?.length ? { incluye: p.comboComponents.map((c) => `${c.quantity} x ${c.name}${c.variantName ? ` (${c.variantName})` : ""}`) } : {}),
      })),
      ...(products.length > 40 ? { aviso: "Hay más productos: afiná la búsqueda." } : {}),
      ...(found.length === 0 ? { aviso: "La búsqueda no encontró coincidencias: este es el menú completo. Revisalo antes de decir que algo no hay (el cliente puede haberlo escrito distinto)." } : {}),
    };
  }

  private businessInfo() {
    const { business } = this.context;
    return {
      nombre: business.name,
      direccion: business.address,
      abiertoAhora: this.context.openNow,
      horarios: weekSchedule(this.context.hours),
      retiroEnLocal: business.pickupEnabled,
      delivery: business.deliveryEnabled,
      ...(business.deliveryZonesEnabled !== false
        ? { zonasDelivery: this.context.zones.map((z) => ({ zoneId: z.id, nombre: z.name, costoEnvio: formatCents(z.feeCents), demoraMinutos: z.estimatedMinutes })) }
        : { envio: "sin cargo: solo se cobran los productos", zonasDelivery: "no se usan: no pidas zona" }),
      mediosDePago: this.context.paymentMethods.map((m) => ({ codigo: m.code, nombre: m.name })),
      pedidoMinimo: business.minOrderCents > 0 ? formatCents(business.minOrderCents) : "sin mínimo",
      tiempoPreparacionMinutos: business.prepTimeMinutes,
      tiempoDeliveryMinutos: business.deliveryTimeMinutes,
    };
  }

  private async quote(args: Record<string, unknown>) {
    if (!this.context.openNow) return { error: "El local está cerrado: no se toman pedidos ahora.", horarios: weekSchedule(this.context.hours) };
    // Caso real: sin ver_menu en la respuesta, el modelo adivinó el variantId y cotizó la mediana en vez de la grande.
    // Se le entregan los ids reales acá mismo (en otra prueba leyó un "usá ver_menu" como "no hay stock").
    if (!this.state.menuSeen) {
      this.state.menuSeen = true;
      return {
        error: "Todavía no se cotizó: faltaba verificar los ids. NO es falta de stock. Volvé a llamar cotizar_pedido ahora usando productId, variantId y extraIds de esta lista.",
        productos: this.menu("").productos,
      };
    }
    const paymentMethod = resolvePaymentCode(args.paymentMethod, this.context.paymentMethods);
    if (!paymentMethod) {
      return { error: "Ese medio de pago no está habilitado.", mediosDePagoHabilitados: this.context.paymentMethods.map((m) => `${m.code} (${m.name})`) };
    }
    // Con más de un medio de pago, el medio sale de lo que escribió el cliente (el modelo a veces asumía efectivo).
    if (this.context.paymentMethods.length > 1) {
      const chosen = paymentChosen(this.customerTexts, this.context.paymentMethods);
      const names = this.context.paymentMethods.map((m) => m.name.toLowerCase()).join(" o ");
      if (!chosen) return { error: `Todavía no se cotizó: falta que el cliente elija cómo paga. Preguntale si paga con ${names} (junto con lo que falte).` };
      if (chosen !== paymentMethod) {
        const name = this.context.paymentMethods.find((m) => m.code === chosen)!.name;
        return { error: `El cliente eligió pagar con ${name}: volvé a cotizar con paymentMethod ${chosen}.` };
      }
    }
    const order = parseOrderArgs({ ...args, paymentMethod });
    if (typeof order === "string") return { error: order };
    const pizzas = order.items.reduce((sum, item) => sum + (/pizza/i.test(this.context.products.find((p) => p.id === item.productId)?.category ?? "") ? item.quantity : 0), 0);
    if (pizzas >= LARGE_ORDER_PIZZAS) {
      this.state.handoffReason = `Pedido grande (${pizzas} pizzas): lo arma una persona.`;
      return { error: "Los pedidos de 10 pizzas o más los arma una persona del local: avisale que en breve lo atienden." };
    }
    // Prueba real: sin la dirección del cliente, el modelo cotizó con la dirección del local.
    if (order.address && sameAddress(order.address.street, this.context.business.address)) {
      return { error: "Esa es la dirección del local, no la del cliente. Pedile la dirección de entrega (calle y número)." };
    }
    const quote = await this.panel.quote(order);
    const summary = quoteSummary(quote, order, this.context);
    const id = await withTransaction((client) =>
      insertQuote({ conversationId: this.conversation.id, orderInput: order, totalCents: quote.totalCents, summary, ttlMinutes: QUOTE_TTL_MINUTES }, client),
    );
    const totalText = formatCents(quote.totalCents);
    this.state.quote = { id, summary, totalText };
    return { total: totalText, resumen: summary, instrucciones: "Mostrale este resumen tal cual al cliente y preguntale si lo confirma." };
  }

  private async confirm(args: Record<string, unknown>) {
    // Caso real: el id de la cotización no queda en el historial y el modelo lo adivinaba (usó la de un pedido viejo).
    // Se confirma siempre la cotización abierta de la conversación (hay a lo sumo una).
    const quote = await findOpenQuote(this.conversation.id);
    if (!quote) return { error: "No hay un resumen pendiente de confirmar: cotizá el pedido y mostrale el resumen al cliente." };
    if (quote.expiresAt.getTime() < Date.now()) {
      await setQuoteStatus(quote.id, "EXPIRED", null);
      return { error: `La cotización venció (${QUOTE_TTL_MINUTES} minutos): volvé a cotizar.` };
    }
    if (!this.context.openNow) return { error: "El local está cerrado: no se toman pedidos ahora.", horarios: weekSchedule(this.context.hours) };
    const totalText = formatCents(quote.totalCents);
    const answers = await quoteAnswers(quote, totalText);
    if (!answers?.length) {
      return { error: "El cliente todavía no vio y respondió el resumen de esta cotización. Mostráselo y esperá su confirmación." };
    }
    if (!answers.some(isAffirmative)) {
      return { error: "El cliente todavía no dijo que sí al resumen. Preguntale si confirma el pedido y esperá un \"sí\" antes de registrarlo." };
    }
    if (this.conversation.customerId === null && this.conversation.phoneE164 === null) {
      this.state.handoffReason = "Quiere hacer un pedido pero WhatsApp no muestra su número: vincular el cliente.";
      return { error: "No se puede registrar el pedido automáticamente: una persona del local lo va a continuar." };
    }
    const customerName = text(args.customerName, 80) || null;
    try {
      const order = await this.panel.createOrder({
        conversationId: this.conversation.id,
        customerName,
        order: quote.orderInput as PanelOrderInput,
        expectedTotalCents: quote.totalCents,
      });
      await setQuoteStatus(quote.id, "ORDERED", order.id);
      this.state.orderNumber = order.number;
      const deliveryType = (quote.orderInput as PanelOrderInput).deliveryType;
      const template = await findTemplate(deliveryType === "DELIVERY" ? "ORDER_OUT_FOR_DELIVERY" : "ORDER_READY_PICKUP").catch(() => null);
      const paysByTransfer = (quote.orderInput as PanelOrderInput).paymentMethod === "TRANSFER";
      this.state.confirmation = orderConfirmedMessage({
        number: order.number,
        totalText: formatCents(order.totalCents),
        deliveryType,
        willNotify: template?.isEnabled === true,
        transfer: paysByTransfer ? (this.context.transfer ?? null) : null,
      });
      return { ok: true, numeroPedido: order.number, total: formatCents(order.totalCents), mensaje: "Pedido registrado. El sistema le manda al cliente el mensaje de confirmación con el número y el total." };
    } catch (error) {
      if (!(error instanceof PanelError)) throw error;
      if (error.code === "PRICE_CHANGED") {
        await setQuoteStatus(quote.id, "SUPERSEDED", null);
        return { error: "Los precios o la disponibilidad cambiaron: volvé a cotizar y mostrale el nuevo resumen." };
      }
      if (error.code === "CUSTOMER_NAME_REQUIRED") return { error: "Pedile al cliente su nombre y apellido y volvé a confirmar con customerName." };
      if (error.code === "CUSTOMER_UNKNOWN") {
        this.state.handoffReason = "Quiere hacer un pedido pero WhatsApp no muestra su número: vincular el cliente.";
        return { error: "No se puede registrar el pedido automáticamente: una persona del local lo va a continuar." };
      }
      throw error;
    }
  }

  private async savedAddresses() {
    if (this.conversation.customerId === null) return { direcciones: [], aviso: "No hay un cliente registrado en esta conversación: pedile la dirección." };
    const addresses = await this.panel.customerAddresses(this.conversation.customerId);
    if (addresses.length === 0) return { direcciones: [], aviso: "El cliente no tiene direcciones guardadas: pedile la dirección." };
    return {
      direcciones: addresses.map((a) => ({
        street: a.street,
        details: a.details || undefined,
        instructions: a.deliveryInstructions || undefined,
        zoneId: a.zoneId ?? undefined,
        zona: a.zoneName ?? undefined,
        principal: a.isDefault,
      })),
      uso: "Preguntale si el delivery es a la principal (mostrala). Si confirma, pasá a cotizar_pedido address = { street, details, instructions } y zoneId tal cual.",
    };
  }

  private async orderStatus() {
    if (this.conversation.customerId === null) return { pedidos: [], aviso: "No hay un cliente registrado en esta conversación." };
    const orders = await this.panel.customerOrders(this.conversation.customerId);
    this.state.statusChecked = true;
    return {
      pedidos: orders.map((o) => ({ numero: o.number, estado: o.statusLabel, entrega: DELIVERY_LABEL[o.deliveryType], total: formatCents(o.totalCents), fecha: o.createdAt })),
    };
  }
}
