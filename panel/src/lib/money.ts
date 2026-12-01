// Conversión pesos ↔ centavos para formularios. Toda la lógica de negocio usa centavos enteros.

export const MAX_PRICE_CENTS = 100_000_000; // $ 1.000.000

/**
 * Convierte lo que escribe el usuario a centavos, sin aritmética de punto flotante.
 * Formato argentino: "." separa miles y "," decimales. Acepta "8500", "8.500", "8.500,50", "$ 1.500", "0,5".
 * Devuelve null si el texto no es un importe válido (máx. 2 decimales).
 */
export function parsePesosToCents(input: string): number | null {
  const clean = input.replace(/\$/g, "").replace(/\s/g, "");
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(clean)) return null;
  const [integerPart, decimalPart = ""] = clean.split(",");
  const pesos = integerPart!.replace(/\./g, "");
  const cents = Number(pesos) * 100 + Number(decimalPart.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

/** Centavos → texto editable sin símbolo: 850050 → "8.500,50"; 850000 → "8.500". */
export function centsToPesosInput(cents: number): string {
  const pesos = Math.trunc(cents / 100);
  const rest = cents % 100;
  const grouped = String(pesos).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return rest === 0 ? grouped : `${grouped},${String(rest).padStart(2, "0")}`;
}
