// Cálculo de totales del pedido en centavos enteros. Módulo puro.
// Los precios de entrada vienen SIEMPRE del catálogo leído en el servidor, nunca del cliente.

/** Tope de un pedido: $ 10.000.000 (evita desbordes y errores de tipeo groseros). */
export const MAX_ORDER_TOTAL_CENTS = 1_000_000_000;

export interface PricedLine {
  unitPriceCents: number;
  extrasCents: number[];
  quantity: number;
}

export interface LineTotals {
  unitPriceCents: number;
  extrasUnitCents: number;
  lineTotalCents: number;
}

export interface OrderTotals {
  lines: LineTotals[];
  subtotalCents: number;
  deliveryFeeCents: number;
  totalCents: number;
}

function assertCents(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${label} debe ser un entero en centavos no negativo`);
}

/** (precio unitario + extras) × cantidad por línea; subtotal = suma de líneas; total = subtotal + envío. */
export function calculateTotals(lines: PricedLine[], deliveryFeeCents: number): OrderTotals {
  assertCents(deliveryFeeCents, "El costo de envío");
  const lineTotals = lines.map((line) => {
    assertCents(line.unitPriceCents, "El precio unitario");
    if (!Number.isInteger(line.quantity) || line.quantity < 1) throw new Error("La cantidad debe ser un entero positivo");
    line.extrasCents.forEach((cents) => assertCents(cents, "El precio de un extra"));
    const extrasUnitCents = line.extrasCents.reduce((sum, cents) => sum + cents, 0);
    return { unitPriceCents: line.unitPriceCents, extrasUnitCents, lineTotalCents: (line.unitPriceCents + extrasUnitCents) * line.quantity };
  });
  const subtotalCents = lineTotals.reduce((sum, line) => sum + line.lineTotalCents, 0);
  const totalCents = subtotalCents + deliveryFeeCents;
  if (!Number.isSafeInteger(totalCents)) throw new Error("Total fuera de rango");
  return { lines: lineTotals, subtotalCents, deliveryFeeCents, totalCents };
}

/** Saldo pendiente de cobro (nunca negativo). */
export function balanceDue(totalCents: number, paidCents: number): number {
  return Math.max(0, totalCents - paidCents);
}
