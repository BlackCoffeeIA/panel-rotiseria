import "server-only";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Errors } from "@/lib/errors";

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const IMAGE_FILE_PATTERN = /^[a-f0-9]{32}\.(jpg|png|webp)$/;

export type ImageExtension = "jpg" | "png" | "webp";

export const IMAGE_CONTENT_TYPES: Record<ImageExtension, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

/** Carpeta dentro del volumen de uploads: imágenes de productos o logo del negocio. */
export type ImageFolder = "products" | "branding";

/**
 * Volumen persistente de archivos subidos (fuera de `public/` y de Git). Solo existe al ejecutar: `turbopackIgnore`
 * evita que el build intente rastrear esta ruta y meta archivos del proyecto (o de uploads/) en la imagen.
 */
function imagesDir(folder: ImageFolder): string {
  const root = process.env.UPLOADS_DIR ?? path.join(/* turbopackIgnore: true */ process.cwd(), "uploads");
  return path.join(/* turbopackIgnore: true */ root, folder);
}

/**
 * Detecta el formato por la firma binaria (magic bytes), no por la extensión ni el
 * Content-Type declarado por el navegador.
 */
export function detectImageType(bytes: Uint8Array): ImageExtension | null {
  const b = bytes;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return "png";
  if (
    b.length >= 12 &&
    String.fromCharCode(b[0]!, b[1]!, b[2]!, b[3]!) === "RIFF" &&
    String.fromCharCode(b[8]!, b[9]!, b[10]!, b[11]!) === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

/** Valida y guarda la imagen con un nombre aleatorio generado por el servidor. Devuelve el nombre. */
export async function saveImage(folder: ImageFolder, bytes: Uint8Array): Promise<string> {
  if (bytes.length === 0) throw Errors.validation({ image: "El archivo está vacío." });
  if (bytes.length > MAX_IMAGE_BYTES) throw Errors.payloadTooLarge("La imagen supera los 2 MB.");
  const extension = detectImageType(bytes);
  if (!extension) throw Errors.unsupportedMedia("Formato no permitido. Usá JPG, PNG o WebP.");

  const dir = imagesDir(folder);
  await mkdir(dir, { recursive: true });
  const fileName = `${randomBytes(16).toString("hex")}.${extension}`;
  const temporary = path.join(dir, `.${fileName}.tmp`);
  // Escritura atómica: nunca queda un archivo a medio escribir con el nombre final.
  await writeFile(temporary, bytes, { mode: 0o640 });
  await rename(temporary, path.join(dir, fileName));
  return fileName;
}

export async function readImage(folder: ImageFolder, fileName: string): Promise<{ bytes: Buffer; contentType: string } | null> {
  if (!IMAGE_FILE_PATTERN.test(fileName)) return null;
  try {
    const bytes = await readFile(path.join(imagesDir(folder), fileName));
    const extension = fileName.split(".").pop() as ImageExtension;
    return { bytes, contentType: IMAGE_CONTENT_TYPES[extension] };
  } catch {
    return null;
  }
}

export async function deleteImageFile(folder: ImageFolder, fileName: string): Promise<void> {
  if (!IMAGE_FILE_PATTERN.test(fileName)) return;
  await unlink(path.join(imagesDir(folder), fileName));
}

export const saveProductImage = (bytes: Uint8Array) => saveImage("products", bytes);
export const readProductImage = (fileName: string) => readImage("products", fileName);
export const deleteProductImageFile = (fileName: string) => deleteImageFile("products", fileName);
