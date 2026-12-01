// Proveedor simulado para tests: no se conecta a WhatsApp. Permite inyectar mensajes, acuses y fallas.
import { randomBytes } from "node:crypto";
import { SendError, type IncomingMessage, type ProviderState, type ReceiptUpdate, type SendOptions, type WhatsAppProvider } from "./provider.js";

export class FakeWhatsAppProvider implements WhatsAppProvider {
  state: ProviderState = { status: "DISCONNECTED", phoneE164: null, qr: null, lastError: null };
  readonly sent: { jid: string; text: string; messageId: string; typingMs: number }[] = [];
  /** Números (E.164) que "no tienen WhatsApp". */
  readonly withoutWhatsApp = new Set<string>();
  /** Próximos resultados de envío (se consumen en orden); vacío = éxito. */
  readonly nextSendErrors: SendError[] = [];
  private messageHandler?: (message: IncomingMessage) => Promise<void>;
  private receiptHandler?: (update: ReceiptUpdate) => Promise<void>;
  private stateHandler?: (state: ProviderState) => Promise<void>;

  async connect() {
    await this.setState({ status: "CONNECTED", phoneE164: "+5491100000999", qr: null, lastError: null });
  }
  async disconnect() {
    await this.setState({ ...this.state, status: "DISCONNECTED", qr: null });
  }
  async logout() {
    await this.setState({ status: "LOGGED_OUT", phoneE164: null, qr: null, lastError: null });
  }
  getState() {
    return this.state;
  }
  newMessageId() {
    return `FAKE${randomBytes(8).toString("hex").toUpperCase()}`;
  }
  async resolvePhone(phoneE164: string) {
    return this.withoutWhatsApp.has(phoneE164) ? null : `${phoneE164.slice(1)}@s.whatsapp.net`;
  }
  async sendText(jid: string, text: string, options: SendOptions) {
    if (this.state.status !== "CONNECTED") throw new SendError("WhatsApp no está conectado", "retryable");
    const error = this.nextSendErrors.shift();
    if (error) throw error;
    this.sent.push({ jid, text, messageId: options.messageId, typingMs: options.typingMs });
  }
  /** Audios "descargables" por ID de mensaje. */
  readonly audios = new Map<string, Buffer>();
  async downloadAudio(externalId: string) {
    return this.audios.get(externalId) ?? null;
  }
  onMessage(handler: (message: IncomingMessage) => Promise<void>) {
    this.messageHandler = handler;
  }
  onReceipt(handler: (update: ReceiptUpdate) => Promise<void>) {
    this.receiptHandler = handler;
  }
  onStateChange(handler: (state: ProviderState) => Promise<void>) {
    this.stateHandler = handler;
  }

  // ── Helpers de test ──
  async setState(state: ProviderState) {
    this.state = state;
    await this.stateHandler?.(state);
  }
  async receive(message: IncomingMessage) {
    await this.messageHandler?.(message);
  }
  async receipt(update: ReceiptUpdate) {
    await this.receiptHandler?.(update);
  }
}
