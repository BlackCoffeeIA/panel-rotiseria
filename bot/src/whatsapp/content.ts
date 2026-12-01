// Extracción de contenido de mensajes de Baileys. Módulo puro (testeable sin conexión).
import type { MessageType } from "./provider.js";

// Forma mínima de proto.IMessage que se usa acá (evita acoplar el resto del código a los tipos de Baileys).
export interface RawMessageContent {
  conversation?: string | null;
  extendedTextMessage?: { text?: string | null } | null;
  imageMessage?: { caption?: string | null } | null;
  videoMessage?: { caption?: string | null } | null;
  audioMessage?: { seconds?: number | null; mimetype?: string | null } | null;
  documentMessage?: { fileName?: string | null; caption?: string | null } | null;
  documentWithCaptionMessage?: { message?: RawMessageContent | null } | null;
  stickerMessage?: object | null;
  locationMessage?: object | null;
  liveLocationMessage?: object | null;
  contactMessage?: object | null;
  contactsArrayMessage?: object | null;
  ephemeralMessage?: { message?: RawMessageContent | null } | null;
  viewOnceMessage?: { message?: RawMessageContent | null } | null;
  viewOnceMessageV2?: { message?: RawMessageContent | null } | null;
  protocolMessage?: object | null;
  reactionMessage?: object | null;
  senderKeyDistributionMessage?: object | null;
  [key: string]: unknown;
}

const withCaption = (label: string, caption?: string | null) => (caption?.trim() ? `${label} ${caption.trim()}` : label);

/**
 * Tipo y texto a guardar. Devuelve null para mensajes que no son de conversación
 * (protocolo, reacciones, distribución de claves): esos no se guardan.
 */
export function extractContent(raw: RawMessageContent | null | undefined): { type: MessageType; body: string } | null {
  if (!raw) return null;
  const inner = raw.ephemeralMessage?.message ?? raw.viewOnceMessage?.message ?? raw.viewOnceMessageV2?.message ?? raw.documentWithCaptionMessage?.message;
  if (inner) return extractContent(inner);
  if (raw.protocolMessage || raw.reactionMessage) return null;

  const text = raw.conversation ?? raw.extendedTextMessage?.text;
  if (typeof text === "string" && text.length > 0) return { type: "TEXT", body: text.slice(0, 4096) };
  if (raw.imageMessage) return { type: "IMAGE", body: withCaption("[Imagen]", raw.imageMessage.caption) };
  if (raw.videoMessage) return { type: "VIDEO", body: withCaption("[Video]", raw.videoMessage.caption) };
  if (raw.audioMessage) return { type: "AUDIO", body: "[Audio]" };
  if (raw.documentMessage) return { type: "DOCUMENT", body: withCaption("[Documento]", raw.documentMessage.caption ?? raw.documentMessage.fileName) };
  if (raw.stickerMessage) return { type: "STICKER", body: "[Sticker]" };
  if (raw.locationMessage || raw.liveLocationMessage) return { type: "LOCATION", body: "[Ubicación]" };
  if (raw.contactMessage || raw.contactsArrayMessage) return { type: "CONTACT", body: "[Contacto]" };
  // Solo distribución de claves (llega junto a otros mensajes): no es contenido.
  const keys = Object.keys(raw).filter((key) => raw[key] != null && key !== "messageContextInfo");
  if (keys.length === 0 || keys.every((key) => key === "senderKeyDistributionMessage")) return null;
  return { type: "OTHER", body: "[Mensaje no soportado]" };
}
