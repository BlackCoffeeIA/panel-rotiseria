// Medios de pago que ofrece el local: por ahora solo efectivo y transferencia.
// Mercado Pago y Tarjeta siguen en el catálogo (pedidos viejos), apagados y fuera de Configuración.
// Módulo puro: lo usan el servidor y la UI.

export const OFFERED_PAYMENT_CODES: readonly string[] = ["CASH", "TRANSFER"];

export const TRANSFER_ALIAS_PATTERN = /^[A-Za-z0-9.-]{6,20}$/;
export const TRANSFER_CBU_PATTERN = /^[0-9]{22}$/;

/** Con alias o CBU/CVU cargado se puede pedir una transferencia (si no, la IA no la ofrece). */
export function transferReady(transfer: { alias: string; cbu: string }): boolean {
  return transfer.alias !== "" || transfer.cbu !== "";
}
