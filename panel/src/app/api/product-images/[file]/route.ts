import { apiHandler } from "@/lib/auth/api";
import { Errors } from "@/lib/errors";
import { readProductImage } from "@/lib/uploads";

/** Sirve imágenes de productos desde el volumen de uploads (solo usuarios con acceso al catálogo). */
export const GET = apiHandler<{ file: string }>({ permission: "products:read" }, async (_request, { params }) => {
  const image = await readProductImage(String(params.file));
  if (!image) throw Errors.notFound("Imagen no encontrada.");
  const response = new Response(new Uint8Array(image.bytes), {
    headers: {
      "Content-Type": image.contentType,
      // El nombre es único por archivo: se puede guardar en la caché privada del navegador.
      "Cache-Control": "private, max-age=86400, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
  return response;
});
