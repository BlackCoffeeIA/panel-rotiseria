// Normalización de teléfonos a E.164, pensada para números argentinos (WhatsApp usa +549…).

/**
 * Normaliza un teléfono a E.164 o devuelve null si no es válido.
 *
 * Argentina (sin prefijo internacional se asume AR, celular):
 *   "11 2345-6789"        → +5491123456789
 *   "011 15 2345-6789"    → +5491123456789   (quita el 0 y el 15)
 *   "+54 9 11 2345-6789"  → +5491123456789
 *   "+54 11 2345-6789"    → +5491123456789   (agrega el 9 de celular, como lo usa WhatsApp)
 *   "5491123456789"       → +5491123456789   (formato de WhatsApp)
 * Otros países: "+<código><número>" con 8 a 15 dígitos se respeta tal cual.
 *
 * Limitación: el "15" de celulares se quita probando códigos de área de 2, 3 y 4 dígitos;
 * en casos ambiguos se prioriza el área 11 (AMBA).
 */
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim();
  const hasPlus = trimmed.startsWith("+") || trimmed.startsWith("00");
  let digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("00")) digits = digits.slice(2);
  if (!digits) return null;

  if (hasPlus || digits.startsWith("54")) {
    if (digits.startsWith("54")) {
      let national = digits.slice(2);
      if (national.startsWith("9")) national = national.slice(1);
      const normalized = normalizeArgentineNational(national);
      return normalized ? `+549${normalized}` : null;
    }
    // Otro país: se valida solo el largo E.164.
    return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
  }

  const normalized = normalizeArgentineNational(digits);
  return normalized ? `+549${normalized}` : null;
}

/** Número nacional argentino (sin 54/9) → 10 dígitos área+abonado, quitando 0 y 15. */
function normalizeArgentineNational(value: string): string | null {
  let national = value.startsWith("0") ? value.slice(1) : value;
  if (national.length === 12) {
    // Tiene "15" después del código de área: probar áreas de 2, 3 y 4 dígitos.
    const areaLengths = national.startsWith("11") ? [2] : [2, 3, 4];
    const area = areaLengths.find((length) => national.slice(length, length + 2) === "15");
    if (area === undefined) return null;
    national = national.slice(0, area) + national.slice(area + 2);
  }
  return /^[1-9]\d{9}$/.test(national) ? national : null;
}

/** Formato legible: +5491123456789 → "11 2345-6789"; otros → E.164 sin cambios. */
export function formatPhone(e164: string): string {
  const match = /^\+549(\d{10})$/.exec(e164);
  if (!match) return e164;
  const national = match[1]!;
  if (national.startsWith("11")) return `11 ${national.slice(2, 6)}-${national.slice(6)}`;
  return `${national.slice(0, 3)} ${national.slice(3, 6)}-${national.slice(6)}`;
}
