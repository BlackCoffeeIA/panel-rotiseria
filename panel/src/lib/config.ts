import "server-only";

/** Versión mínima del esquema que necesita esta versión del panel. */
export const REQUIRED_SCHEMA_VERSION = "0018";

export const APP_VERSION = "0.2.0";

export const BUSINESS_TIMEZONE = "America/Argentina/Buenos_Aires";

/** Orígenes permitidos para peticiones que modifican datos (lista separada por comas). */
export function allowedOrigins(): string[] {
  return (process.env.PANEL_ORIGIN ?? "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

/** Modo PC: también se entra desde tablets y celulares de la red del local por la IP de la PC (ver auth/origin.ts). */
export function lanAccessEnabled(): boolean {
  return process.env.PANEL_ALLOW_LAN === "true";
}

/** Interruptor general de avisos automáticos de pedidos (el mismo valor que usa el bot). Solo para mostrarlo. */
export function notificationsServerEnabled(): boolean {
  return process.env.WHATSAPP_NOTIFICATIONS_ENABLED === "true";
}

/** Cookies `Secure` cuando el panel se sirve por HTTPS. */
export function isSecureDeployment(): boolean {
  return allowedOrigins().some((origin) => origin.startsWith("https://"));
}
