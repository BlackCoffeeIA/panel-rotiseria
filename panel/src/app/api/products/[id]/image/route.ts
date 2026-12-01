import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/auth/api";
import { Errors } from "@/lib/errors";
import { setProductImage } from "@/lib/services/catalog";
import { deleteProductImageFile, MAX_IMAGE_BYTES, saveProductImage } from "@/lib/uploads";
import { parseRouteId } from "@/lib/validation/fields";

type Params = { id: string };

/** Sube la imagen (multipart, campo `image`). El formato se valida por contenido y el nombre lo genera el servidor. */
export const POST = apiHandler<Params>({ permission: "products:write" }, async (request, { session, params }) => {
  const id = parseRouteId(params.id);
  // Corta antes de leer el cuerpo si el tamaño declarado ya excede el límite.
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_IMAGE_BYTES + 64 * 1024) throw Errors.payloadTooLarge("La imagen supera los 2 MB.");

  let file: FormDataEntryValue | null;
  try {
    file = (await request.formData()).get("image");
  } catch {
    throw Errors.badRequest("Se esperaba un formulario multipart con el campo image.");
  }
  if (!(file instanceof File)) throw Errors.validation({ image: "Elegí una imagen." });

  const fileName = await saveProductImage(new Uint8Array(await file.arrayBuffer()));
  try {
    const version = await setProductImage(id, fileName, session!.user.id);
    return NextResponse.json({ imageFile: fileName, version }, { status: 201 });
  } catch (error) {
    await deleteProductImageFile(fileName).catch(() => undefined);
    throw error;
  }
});

export const DELETE = apiHandler<Params>({ permission: "products:write" }, async (_request, { session, params }) => {
  const version = await setProductImage(parseRouteId(params.id), null, session!.user.id);
  return NextResponse.json({ version });
});
