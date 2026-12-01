const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Protección CSRF complementaria a SameSite=Lax: toda petición que modifica datos
 * debe traer un header Origin incluido en la lista permitida (PANEL_ORIGIN).
 */
export function isOriginAllowed(method: string, origin: string | null, allowed: readonly string[]): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return true;
  if (!origin || allowed.length === 0) return false;
  return allowed.includes(origin.replace(/\/+$/, ""));
}

/** IPv4 de red privada (RFC 1918): 10.x.x.x, 172.16–31.x.x y 192.168.x.x. */
function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^(0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255)) return false;
  const [a, b] = parts.map(Number) as [number, number];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/**
 * Modo PC con acceso desde la red del local (PANEL_ALLOW_LAN=true): la IP de la PC puede cambiar, así que además de
 * PANEL_ORIGIN se acepta un Origin con una IP privada que sea exactamente el Host de la petición (mismo origen).
 * Solo IPs, nunca nombres: con un nombre de dominio un sitio externo podría apuntarlo a la red local (DNS rebinding).
 */
export function isLanSameOrigin(origin: string | null, host: string | null): boolean {
  if (!origin || !host) return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.origin !== origin.replace(/\/+$/, "")) return false;
  return isPrivateIpv4(url.hostname) && url.host === host.toLowerCase();
}
