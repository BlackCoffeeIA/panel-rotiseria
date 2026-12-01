// Abstracción del proveedor de WhatsApp. Baileys es la única implementación real en v1;
// permite cambiar a la API oficial sin tocar el resto del bot.

export type ConnectionStatus = "DISCONNECTED" | "CONNECTING" | "QR_PENDING" | "CONNECTED" | "LOGGED_OUT";

export interface ProviderState {
  status: ConnectionStatus;
  phoneE164: string | null;
  /** Texto del QR (solo en QR_PENDING). Nunca se loguea. */
  qr: string | null;
  lastError: string | null;
}

export type MessageType = "TEXT" | "IMAGE" | "AUDIO" | "VIDEO" | "DOCUMENT" | "STICKER" | "LOCATION" | "CONTACT" | "OTHER";

export interface IncomingMessage {
  externalId: string;
  /** JID del chat (normalizado). */
  chatJid: string;
  /** JID alternativo con número, si WhatsApp lo informa para un chat "@lid". */
  phoneJid: string | null;
  fromMe: boolean;
  /** Nombre de perfil del contacto (no se informa en mensajes propios). */
  profileName: string | null;
  type: MessageType;
  /** Texto del mensaje o descripción ("[Imagen]") para tipos no soportados. */
  body: string;
  timestamp: Date;
  /** Datos del audio (para decidir si se transcribe sin descargarlo). */
  audio?: { seconds: number | null; mimetype: string | null };
}

export type ReceiptStatus = "SENT" | "DELIVERED" | "READ";

export interface ReceiptUpdate {
  externalId: string;
  status: ReceiptStatus;
}

/**
 * Error de envío.
 * - `uncertain`: pudo haber salido (se cortó durante el envío) → no se reintenta solo.
 * - `permanent`: no tiene sentido reintentar (p. ej. el número no tiene WhatsApp).
 */
export class SendError extends Error {
  constructor(
    message: string,
    public readonly kind: "retryable" | "uncertain" | "permanent",
  ) {
    super(message);
    this.name = "SendError";
  }
}

export interface SendOptions {
  /** ID generado antes de enviar: así el eco y los acuses se reconocen aunque se corte la conexión. */
  messageId: string;
  /** Mostrar "escribiendo…" durante este tiempo antes de enviar (parecer humano). */
  typingMs: number;
}

export interface WhatsAppProvider {
  connect(): Promise<void>;
  /** Cierra la conexión conservando la sesión (no hace falta volver a escanear el QR). */
  disconnect(): Promise<void>;
  /** Cierra la sesión en WhatsApp y borra las credenciales locales (hará falta un QR nuevo). */
  logout(): Promise<void>;
  getState(): ProviderState;
  newMessageId(): string;
  /** JID real del número si tiene WhatsApp; null si no tiene. */
  resolvePhone(phoneE164: string): Promise<string | null>;
  sendText(jid: string, text: string, options: SendOptions): Promise<void>;
  /** Descarga un audio recibido hace poco (para transcribirlo). null si ya no está disponible. */
  downloadAudio(externalId: string): Promise<Buffer | null>;
  onMessage(handler: (message: IncomingMessage) => Promise<void>): void;
  onReceipt(handler: (update: ReceiptUpdate) => Promise<void>): void;
  onStateChange(handler: (state: ProviderState) => Promise<void>): void;
}
