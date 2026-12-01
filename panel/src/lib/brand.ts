// Reglas de marca compartidas por servidor y UI (módulo puro, sin `server-only`).

/** Nombre de la plantilla: se usa mientras el negocio no cargue el suyo en Configuración. */
export const DEFAULT_BUSINESS_NAME = "Rotiseria Panel";
export const DEFAULT_LOGO_URL = "/branding/logo-default.svg";

/** URL del logo: el subido por el negocio o el genérico. */
export function logoUrlFor(logoFile: string | null): string {
  return logoFile ? `/api/branding/logo/${logoFile}` : DEFAULT_LOGO_URL;
}
