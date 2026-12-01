import { apiHandler } from "@/lib/auth/api";
import { Errors } from "@/lib/errors";
import { getBranding } from "@/lib/repositories/settings";
import { readImage } from "@/lib/uploads";

/**
 * Logo del negocio. Público (se ve en el login, antes de iniciar sesión), pero solo sirve el logo VIGENTE: los
 * anteriores y cualquier otro archivo del volumen responden 404.
 */
export const GET = apiHandler<{ file: string }>({ public: true }, async (_request, { params }) => {
  const fileName = String(params.file);
  const { logoFile } = await getBranding();
  const image = logoFile === fileName ? await readImage("branding", fileName) : null;
  if (!image) throw Errors.notFound("Imagen no encontrada.");
  return new Response(new Uint8Array(image.bytes), {
    headers: {
      "Content-Type": image.contentType,
      // El nombre cambia con cada logo nuevo: se puede guardar en caché sin vencimiento.
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
});
