import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/auth/api";
import { Errors } from "@/lib/errors";
import { setBusinessLogo } from "@/lib/services/settings";
import { deleteImageFile, MAX_IMAGE_BYTES, saveImage } from "@/lib/uploads";

/** Sube el logo del negocio (multipart, campo `image`). Formato validado por contenido; el nombre lo genera el servidor. */
export const POST = apiHandler({ permission: "settings:write" }, async (request, { session }) => {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_IMAGE_BYTES + 64 * 1024) throw Errors.payloadTooLarge("La imagen supera los 2 MB.");

  let file: FormDataEntryValue | null;
  try {
    file = (await request.formData()).get("image");
  } catch {
    throw Errors.badRequest("Se esperaba un formulario multipart con el campo image.");
  }
  if (!(file instanceof File)) throw Errors.validation({ image: "Elegí una imagen." });

  const fileName = await saveImage("branding", new Uint8Array(await file.arrayBuffer()));
  try {
    await setBusinessLogo(fileName, session!.user.id);
  } catch (error) {
    await deleteImageFile("branding", fileName).catch(() => undefined);
    throw error;
  }
  return NextResponse.json({ logoFile: fileName }, { status: 201 });
});

/** Vuelve al logo genérico del panel. */
export const DELETE = apiHandler({ permission: "settings:write" }, async (_request, { session }) => {
  await setBusinessLogo(null, session!.user.id);
  return NextResponse.json({ logoFile: null });
});
