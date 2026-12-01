import "server-only";
import Image from "next/image";
import { getBrandingSafe } from "@/lib/branding";

/**
 * Logo del negocio (subido en Configuración) o el genérico de la plantilla. Se muestra sin recortes ni modificaciones.
 */
export async function Logo({ size }: { size: number }) {
  const { name, logoUrl } = await getBrandingSafe();
  return <Image src={logoUrl} alt={name} width={size} height={size} priority unoptimized className="rounded-2xl object-contain" />;
}
