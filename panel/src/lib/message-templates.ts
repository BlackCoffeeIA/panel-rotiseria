// Avisos automáticos de pedidos por WhatsApp (message_templates). Módulo puro (servidor, UI y tests).
// El bot reemplaza {nombre}, {pedido} y {negocio} al enviar (bot/src/lib/template.ts).

export const TEMPLATE_VARIABLES = ["nombre", "pedido", "negocio"] as const;
export const TEMPLATE_MAX_LENGTH = 1000;

/** Avisos que el bot sabe mandar, en el orden del pedido. Las demás plantillas (bienvenida, en preparación) no se usan. */
export const ORDER_NOTICES = [
  { code: "ORDER_CONFIRMED", label: "Pedido confirmado", when: "Cuando el local confirma el pedido." },
  { code: "ORDER_READY_PICKUP", label: "Listo para retirar", when: "Cuando un pedido para retirar está listo." },
  { code: "ORDER_OUT_FOR_DELIVERY", label: "Salió a reparto", when: "Cuando un pedido con delivery sale del local." },
] as const;

export type OrderNoticeCode = (typeof ORDER_NOTICES)[number]["code"];

export function isOrderNoticeCode(value: unknown): value is OrderNoticeCode {
  return ORDER_NOTICES.some((notice) => notice.code === value);
}

/** Problema del texto (o null): vacío, demasiado largo o con variables que el bot no conoce. */
export function templateProblem(body: string): string | null {
  if (!body.trim()) return "El texto del aviso es obligatorio.";
  if (body.length > TEMPLATE_MAX_LENGTH) return `El texto no puede superar ${TEMPLATE_MAX_LENGTH} caracteres.`;
  const unknown = [...body.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!).filter((name) => !(TEMPLATE_VARIABLES as readonly string[]).includes(name));
  if (unknown.length > 0) return `Variable desconocida: {${unknown[0]}}. Podés usar {nombre}, {pedido} y {negocio}.`;
  return null;
}

/** Vista previa con datos de ejemplo. */
export function previewTemplate(body: string, businessName: string): string {
  const sample: Record<string, string> = { nombre: "Ana", pedido: "1024", negocio: businessName || "Tu Rotisería" };
  return body.replace(/\{(\w+)\}/g, (match, key: string) => sample[key] ?? match);
}
