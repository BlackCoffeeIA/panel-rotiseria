import "server-only";
import { cache } from "react";
import { DEFAULT_BUSINESS_NAME, DEFAULT_LOGO_URL, logoUrlFor } from "@/lib/brand";
import { getBranding } from "@/lib/repositories/settings";

export interface Branding {
  name: string;
  logoUrl: string;
  /** true si el negocio subió su logo (si no, se ve el genérico). */
  customLogo: boolean;
}

/**
 * Marca del negocio para títulos, login y menú (memorizada por render). Si la base no responde, usa la genérica:
 * el login nunca debe romperse por no poder leer el logo.
 */
export const getBrandingSafe = cache(async (): Promise<Branding> => {
  try {
    const { businessName, logoFile } = await getBranding();
    return {
      name: businessName.trim() || DEFAULT_BUSINESS_NAME,
      logoUrl: logoUrlFor(logoFile),
      customLogo: Boolean(logoFile),
    };
  } catch {
    return { name: DEFAULT_BUSINESS_NAME, logoUrl: DEFAULT_LOGO_URL, customLogo: false };
  }
});
