// Presentación de conversaciones y estado de WhatsApp. Módulo puro (servidor y UI).
import { formatPhone } from "@/lib/phone";

/**
 * Nombre a mostrar: cliente vinculado → nombre de perfil de WhatsApp → teléfono → código temporal.
 * Un contacto con número oculto (@lid) nunca se asocia a otro número.
 */
export function conversationTitle(c: { id: number; customerName: string | null; profileName: string | null; phoneE164: string | null }): string {
  return c.customerName ?? c.profileName ?? (c.phoneE164 ? formatPhone(c.phoneE164) : contactCode(c.id));
}

export function contactCode(id: number): string {
  return `Contacto #${String(id).padStart(4, "0")}`;
}

/** El bot se considera caído si no da señal de vida en este tiempo. */
export const BOT_HEARTBEAT_STALE_MS = 30_000;

export type WhatsAppConnection = "DISCONNECTED" | "CONNECTING" | "QR_PENDING" | "CONNECTED" | "LOGGED_OUT";

export const CONNECTION_LABELS: Record<WhatsAppConnection, string> = {
  DISCONNECTED: "WhatsApp desconectado",
  CONNECTING: "WhatsApp conectando…",
  QR_PENDING: "WhatsApp: falta escanear el QR",
  CONNECTED: "WhatsApp conectado",
  LOGGED_OUT: "WhatsApp: sesión cerrada",
};

export type SendStatus = "PENDING" | "SENT" | "DELIVERED" | "READ" | "FAILED" | "UNCERTAIN";

export const SEND_STATUS_LABELS: Record<SendStatus, string> = {
  PENDING: "Pendiente",
  SENT: "Enviado",
  DELIVERED: "Entregado",
  READ: "Leído",
  FAILED: "No enviado",
  UNCERTAIN: "Envío incierto",
};
