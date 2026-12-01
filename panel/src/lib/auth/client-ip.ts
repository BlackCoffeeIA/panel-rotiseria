/**
 * Dirección del cliente para los límites de intentos. Se toma la ÚLTIMA entrada de X-Forwarded-For: la agrega el
 * reverse proxy propio y no se puede falsificar. Las anteriores las manda el cliente (cualquiera puede inventarlas
 * para esquivar el límite por dirección). El proxy de producción debe fijar o completar ese header.
 */
export function clientIpFromHeaders(forwardedFor: string | null, realIp: string | null): string {
  const last = forwardedFor?.split(",").map((part) => part.trim()).filter(Boolean).pop();
  return (last || realIp?.trim() || "unknown").slice(0, 64);
}
