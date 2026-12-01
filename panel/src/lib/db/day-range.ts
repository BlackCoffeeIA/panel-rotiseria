import "server-only";
import { BUSINESS_TIMEZONE } from "@/lib/config";

/**
 * Filtro por días del negocio [from, to] (YYYY-MM-DD, ambos incluidos) sobre una columna TIMESTAMPTZ.
 * Agrega sus parámetros al final de `values` y las condiciones a `where`. Los días se cortan a la medianoche
 * de Buenos Aires, no de UTC.
 */
export function addDayRange(column: string, range: { from: string; to: string }, values: unknown[], where: string[]): void {
  values.push(BUSINESS_TIMEZONE, range.from, range.to);
  const [tz, from, to] = [values.length - 2, values.length - 1, values.length].map((n) => `$${n}`);
  where.push(`${column} >= (${from}::date::timestamp AT TIME ZONE ${tz})`, `${column} < ((${to}::date + 1)::timestamp AT TIME ZONE ${tz})`);
}
