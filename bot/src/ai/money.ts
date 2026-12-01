// Dinero para la IA. Módulo puro. Mismo formato que el panel ("$ 1.500", con centavos solo si existen).

const moneyFormat = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", minimumFractionDigits: 0, maximumFractionDigits: 2 });

export function formatCents(cents: number): string {
  return moneyFormat.format(cents / 100).replace(/\s/g, " ");
}

// "$ 2.500", "$2500", "$ 2.500,50", "2.500 pesos". Los números sueltos (cantidades, números de pedido) no cuentan.
const AMOUNT = /\$\s?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?|(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?\s?pesos/gi;

/** Importes (en centavos) mencionados en un texto. */
export function amountsIn(text: string): number[] {
  const result: number[] = [];
  for (const match of text.matchAll(AMOUNT)) {
    const integer = (match[1] ?? match[3] ?? "").replace(/\./g, "");
    const decimals = (match[2] ?? match[4] ?? "").padEnd(2, "0");
    if (integer) result.push(Number(integer) * 100 + Number(decimals || "0"));
  }
  return result;
}

/**
 * Importes de la respuesta que NO salen de datos del sistema (resultados de herramientas o mensajes ya enviados).
 * Nunca confiar en precios inventados por el modelo.
 */
export function unverifiedAmounts(reply: string, trustedTexts: string[]): number[] {
  const trusted = new Set(trustedTexts.flatMap(amountsIn));
  return amountsIn(reply).filter((cents) => !trusted.has(cents));
}
