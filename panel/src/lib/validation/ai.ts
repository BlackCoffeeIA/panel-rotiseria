import { FieldValidator } from "@/lib/validation/fields";

/** Tope del límite diario configurable desde el panel: US$ 100 (en millonésimas de dólar). */
export const MAX_DAILY_BUDGET_MICROS = 100_000_000;

export function parseAiSettingsInput(body: unknown): { enabled: boolean; dailyBudgetMicros: number } {
  const v = FieldValidator.from(body);
  const enabled = v.raw("enabled");
  if (typeof enabled !== "boolean") v.fail("enabled", "Valor inválido.");
  const dailyBudgetMicros = v.integer("dailyBudgetMicros", "El límite diario", { min: 0, max: MAX_DAILY_BUDGET_MICROS });
  v.done();
  return { enabled: enabled as boolean, dailyBudgetMicros };
}
