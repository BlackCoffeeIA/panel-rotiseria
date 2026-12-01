// Controles sobre la respuesta del modelo antes de enviarla. Módulo puro.
// Lección de la prueba real (2026-10-12): el modelo armó un resumen "de memoria" reutilizando importes de mensajes
// viejos y afirmó haber registrado un pedido que no existía. Por eso solo se confía en lo que devolvieron las
// herramientas EN ESTA MISMA respuesta.
import { unverifiedAmounts } from "./money.js";

export interface ReplyIssue {
  code: "PRICE" | "ORDER_NUMBER" | "ORDER_CLAIM" | "UNQUOTED_CONFIRM" | "MATH" | "STOCK" | "LIMIT" | "INTERNAL" | "MENU" | "NO_PRICES";
  detail: string;
}

const ORDER_NUMBER = /(?:pedido|n[uú]mero|nro\.?|#)\s*(?:de pedido\s*)?(?:es\s*)?(?:el\s*)?#?\s*(\d{3,7})\b/gi;
const CLAIM_WORDS = /\b(registrad[oa]s?|confirmad[oa]s?|cargad[oa]s?|ingresad[oa]s?|tomad[oa]s?|agendad[oa]s?)\b/i;
/** Pedirle al cliente que confirme ("¿Confirmás el pedido?", "¿Lo confirmás?"). */
const ASKS_CONFIRMATION = /\bconfirm(?:á|a)s\b|\bconfirmamos\b|\bconfirmarlo\b|quer[eé]s confirmar/i;
/** Límite de cantidad inventado. Caso real: "No puedo procesar 4 docenas de empanadas" / "no tenemos esa cantidad". */
const QUANTITY = String.raw`\d+\s*(?:docenas?|unidades|pizzas?|empanadas?|porciones)`;
const INVENTED_LIMIT = new RegExp(
  String.raw`\bno (?:puedo|podemos|se puede)\b[^.!?\n]*${QUANTITY}|\bhasta ${QUANTITY}|\b(?:no (?:tenemos|hay|alcanza|llegamos a) (?:esa|tanta) cantidad|cantidad (?:maxima|limite)|supera el (?:maximo|limite))\b`,
);
/** Cuentas a la vista ("$ 11.000 + $ 500"): prueba real (2026-10-21), aunque se le pidió que no sume. */
const ARITHMETIC = /\$\s?[\d.,]+\s*[+x×*]\s*(?:\$\s?)?[\d.,]+/i;
// Prueba real: "No tengo tu pedido anterior registrado" se bloqueaba como si afirmara haberlo registrado.
const NEGATION = /\bno\s+(fue|est[aá]|qued[oó]|ha sido|se pudo|pudimos|pude)\b|\b(no|ning[uú]n|ninguna|sin)\b[^.!?\n]{0,40}\b(registrad|confirmad|cargad|ingresad|tomad|agendad)/i;

/**
 * Problemas de la respuesta: importes o números de pedido que no salen de las herramientas de esta respuesta, o
 * afirmar que un pedido quedó registrado sin que `confirmar_pedido` lo haya registrado (o sin consultar su estado), o
 * pedir confirmación de un pedido que no se cotizó en esta respuesta.
 */
export function replyIssues(
  reply: string,
  toolOutputs: string[],
  state: { orderNumber: number | null; statusChecked: boolean; quote?: unknown },
): ReplyIssue[] {
  const issues: ReplyIssue[] = [];
  const amounts = unverifiedAmounts(reply, toolOutputs);
  if (amounts.length > 0) issues.push({ code: "PRICE", detail: `Importes sin verificar: ${amounts.length}.` });

  const trusted = toolOutputs.join("\n");
  const numbers = [...reply.matchAll(ORDER_NUMBER)].map((match) => match[1]!).filter((n) => !new RegExp(`\\b${n}\\b`).test(trusted));
  if (numbers.length > 0) issues.push({ code: "ORDER_NUMBER", detail: "Número de pedido que no devolvió ninguna herramienta." });

  if (/\bpedido/i.test(reply) && CLAIM_WORDS.test(reply) && !NEGATION.test(reply) && state.orderNumber === null && !state.statusChecked) {
    issues.push({ code: "ORDER_CLAIM", detail: "Afirmó que un pedido quedó registrado sin registrarlo." });
  }
  // Caso real: el modelo escribió su propio resumen (sin importes) y pidió confirmación sin cotizar.
  // Ejemplo: "🧾 Resumen del pedido … Total: $ 9.000" sin cotizar (el importe
  // coincidía con el menú y pasaba el control de precios). El resumen solo lo arma cotizar_pedido.
  if ((ASKS_CONFIRMATION.test(reply) || /resumen del pedido|\btotal(?: a pagar)?\s*\*?:/i.test(reply)) && !state.quote && state.orderNumber === null) {
    issues.push({ code: "UNQUOTED_CONFIRM", detail: "Pidió confirmar un pedido sin cotizarlo." });
  }
  // Caso real: al mostrar el menú copió las líneas "SIN STOCK HOY" de las instrucciones.
  if (/SIN STOCK HOY/.test(reply)) issues.push({ code: "MENU", detail: "Mostró productos sin stock como parte del menú." });
  // Caso real (gpt-4.1-mini): "uso la opción docena, que es variantId 7?".
  if (/\b(?:variant|product|extra|zone)Ids?\b/i.test(reply)) issues.push({ code: "INTERNAL", detail: "Mencionó datos internos." });
  if (INVENTED_LIMIT.test(normalize(reply))) issues.push({ code: "LIMIT", detail: "Inventó un límite de cantidad." });
  if (ARITHMETIC.test(reply)) issues.push({ code: "MATH", detail: "Hizo cuentas con importes." });
  return issues;
}

/** Problemas leves: se corrigen si se puede, pero no alcanzan para derivar la conversación. */
export const isMinorIssue = (issue: ReplyIssue) => ["MATH", "STOCK", "LIMIT", "INTERNAL", "MENU", "NO_PRICES"].includes(issue.code);

/** A partir de cuántas pizzas un pedido lo atiende una persona. */
export const LARGE_ORDER_PIZZAS = 10;
const NUMBER_WORDS: Record<string, number> = { diez: 10, once: 11, doce: 12, quince: 15, veinte: 20, veinticinco: 25, treinta: 30, cuarenta: 40, cincuenta: 50, cien: 100 };

/**
 * El cliente pide 10 pizzas o más ("30 pizzas", "veinte muzzas"). Prueba real: el modelo a veces lo derivaba y a veces
 * le decía que no podían, así que se decide acá.
 */
export function asksLargeOrder(message: string): boolean {
  const text = normalize(message);
  // Caso real: "40pizzas de muzarella" (número pegado, una sola z) no se detectaba y la IA rechazó el pedido.
  const pizza = String.raw`(?:pi[sz]+as?|pizetas?|mu[sz]+a(?:re?l+a)?s?|mo[sz]+are?l+as?|napolitanas?|fugaz+et+as?)\b`;
  for (const match of text.matchAll(new RegExp(String.raw`(?:\b(\d{1,3})\s*|\b([a-z]+)\s+)(?:de\s+)?${pizza}`, "g"))) {
    const quantity = match[1] ? Number(match[1]) : (NUMBER_WORDS[match[2]!] ?? 0);
    if (quantity >= LARGE_ORDER_PIZZAS) return true;
  }
  return false;
}

/** Palabras que no distinguen un producto de otro. */
const GENERIC_WORDS = new Set(["pizza", "pizzas", "empanada", "empanadas", "con", "sin", "de", "del", "la", "el", "y", "porcion", "grande", "mediana", "chica", "unidad", "docena", "promo"]);
const SAYS_UNAVAILABLE = /\b(no (tenemos|hay|esta disponible|estan disponibles|contamos con|nos queda|queda|trabajamos)|sin stock|agotad[oa]s?)\b/;

/**
 * Dice que no hay un producto que sí está disponible. Prueba real (2026-10-21, gpt-4o-mini, varias veces): "Hoy no
 * tenemos la pizza napolitana" con la napolitana disponible y en el menú de las instrucciones.
 */
export function stockIssues(reply: string, products: { name: string; available: boolean }[]): ReplyIssue[] {
  const words = (name: string) => normalize(name).split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 4 && !GENERIC_WORDS.has(w));
  const unavailableWords = new Set(products.filter((p) => !p.available).flatMap((p) => words(p.name)));
  const sentences = normalize(reply).split(/[.!?\n]|\bpero\b|\bsi hay\b/).filter((s) => SAYS_UNAVAILABLE.test(s));
  const wrong = products.filter((p) => p.available && words(p.name).some((w) => !unavailableWords.has(w) && sentences.some((s) => new RegExp(`\\b${w}`).test(s))));
  return wrong.length ? [{ code: "STOCK", detail: `Dijo que no hay ${wrong.map((p) => p.name).join(", ")}, pero sí hay.` }] : [];
}

/** Productos disponibles que nombra la respuesta (aparecen todas sus palabras distintivas: "Muzzarella", "jamón y queso"). */
export function mentionedProducts<T extends { name: string; available: boolean }>(reply: string, products: T[]): T[] {
  const text = normalize(reply);
  return products.filter((p) => {
    const words = normalize(p.name).split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 4 && !GENERIC_WORDS.has(w));
    return p.available && words.length > 0 && words.every((w) => new RegExp(`\\b${w}`).test(text));
  });
}

/**
 * Ofrece productos sin precios. Ejemplo: a "quiero una pizza" respondió "• Pizza Muzzarella
 * • Pizza Napolitana ¿Te interesa alguna?" sin decir cuánto sale cada una. Lo que el cliente ya nombró no cuenta
 * (repetir su pedido sin precios está bien: el total sale de la cotización).
 */
export function pricelessListIssues(reply: string, products: { name: string; available: boolean }[], customerText = ""): ReplyIssue[] {
  if (reply.includes("$")) return [];
  const named = new Set(mentionedProducts(customerText, products).map((p) => p.name));
  if (mentionedProducts(reply, products).filter((p) => !named.has(p.name)).length < 2) return [];
  return [{ code: "NO_PRICES", detail: "Nombró productos sin sus precios." }];
}

/** Instrucción para los intentos de corrección (el último pide responder sin importes). */
export function correctionFor(issues: ReplyIssue[], lastAttempt = false): string {
  const parts: string[] = [];
  for (const issue of issues.filter((i) => i.code === "STOCK")) parts.push(`${issue.detail} Corregí la respuesta: está disponible (mirá el menú de hoy).`);
  if (issues.some((i) => i.code === "MENU")) parts.push("Para mostrar el menú usá ver_menu y copiá su campo \"texto\": no muestres productos sin stock.");
  if (issues.some((i) => i.code === "NO_PRICES")) {
    parts.push("Cuando nombres productos del menú, poné el precio de cada uno: usá ver_menu con la búsqueda (por ejemplo \"pizza\") y copiá su campo \"texto\" tal cual, después preguntá cuál quiere.");
  }
  if (issues.some((i) => i.code === "INTERNAL")) parts.push("No menciones ids ni datos internos (variantId, productId, etc.): hablale al cliente con los nombres de los productos.");
  if (issues.some((i) => i.code === "LIMIT")) {
    parts.push("No hay límite de cantidad: no digas que no se puede. Usá ver_menu y cotizá la cantidad que pidió (por ejemplo, 4 docenas = 4 del tamaño Docena).");
  }
  if (issues.some((i) => i.code === "MATH")) parts.push("No hagas cuentas con importes (sumas ni multiplicaciones): decí cada precio por separado tal como lo da ver_menu, o usá cotizar_pedido para el total.");
  if (issues.some((i) => i.code === "PRICE")) parts.push("Tu respuesta tiene importes que no devolvió ninguna herramienta en este turno: usá ver_menu o cotizar_pedido y respondé solo con esos importes.");
  if (issues.some((i) => i.code === "UNQUOTED_CONFIRM")) {
    parts.push("No escribas vos el resumen ni pidas confirmación: usá ver_menu y cotizar_pedido; el resumen con el total lo arma el sistema.");
  }
  if (issues.some((i) => i.code === "ORDER_NUMBER" || i.code === "ORDER_CLAIM")) {
    parts.push("No digas que un pedido quedó registrado ni des números de pedido salvo que confirmar_pedido haya devuelto ok en este turno. Si el cliente confirmó el resumen, usá confirmar_pedido; si falta cotizar, usá cotizar_pedido.");
  }
  if (lastAttempt && issues.some((i) => i.code === "PRICE")) parts.push("Último intento: respondé SIN ningún importe (sin signos $), salvo que copies el resumen de cotizar_pedido.");
  return parts.join(" ");
}

const normalize = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** El modelo puede nombrar el medio de pago ("efectivo") en vez del código ("CASH"): se traduce con los habilitados. */
export function resolvePaymentCode(value: unknown, methods: { code: string; name: string }[]): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const raw = value.trim();
  const byCode = methods.find((m) => m.code === raw.toUpperCase());
  if (byCode) return byCode.code;
  const wanted = normalize(raw);
  const byName = methods.find((m) => normalize(m.name) === wanted) ?? methods.find((m) => normalize(m.name).includes(wanted) || wanted.includes(normalize(m.name)));
  return byName?.code ?? null;
}

/** Palabras con las que el cliente elige cada medio de pago (texto normalizado, sin tildes). */
const PAYMENT_WORDS: Record<string, RegExp> = {
  // Con errores de tipeo comunes: "efetivo", "efectibo", "tranferencia", "trasferencia", "transfe".
  CASH: /\b(e[fv][ae]c?t[iy][bv]o|efe|cash|contado|billetes?|en mano)\b/,
  TRANSFER: /(\btr[ae]n?s?f|\balias\b|\bcbu\b|\bcvu\b|mercado ?pago|\bmp\b|\bmepa\b)/,
};

/**
 * Medio de pago que eligió el cliente: el último mensaje suyo que nombra alguno de los habilitados. null = todavía no
 * lo dijo (o nombró varios en el mismo mensaje sin elegir). Con efectivo y
 * transferencia habilitados el bot siempre pregunta; en una prueba real el modelo asumía efectivo.
 */
export function paymentChosen(customerTexts: string[], methods: { code: string }[]): string | null {
  for (const raw of [...customerTexts].reverse()) {
    const text = normalize(raw);
    const named = methods.filter((m) => PAYMENT_WORDS[m.code]?.test(text));
    if (named.length === 1) return named[0]!.code;
    if (named.length > 1) return null;
  }
  return null;
}

/**
 * El cliente aceptó explícitamente ("sí", "dale", "confirmo", 👍…). Prueba real (2026-10-21): el modelo registró un
 * pedido cuando el cliente solo escribió su nombre después del resumen. Un "no…" al principio nunca cuenta.
 */
export function isAffirmative(message: string): boolean {
  const text = normalize(message.replace(/^🎤 Audio(?: \([0-9:]+\))?:\s*/u, ""));
  if (/^no\b/.test(text)) return false;
  return /👍|👌|✅|\b(si+|sip|dale|confirm\w*|ok|okey|okay|oka|listo|perfecto|de una|joya|bueno|buenisimo|correcto|exacto|va|vamos|mandal[oa]|hacelo|genial|barbaro|esta bien|todo bien|asi esta bien)\b/u.test(text);
}
