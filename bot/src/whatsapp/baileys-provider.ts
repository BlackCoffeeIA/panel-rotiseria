// Implementación de WhatsAppProvider con Baileys 6.7.24 (integración NO oficial).
import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  generateMessageIDV2,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
  type WAMessage,
  type WASocket,
} from "@whiskeysockets/baileys";
import qrcodeTerminal from "qrcode-terminal";
import { backoffMs, sleep } from "../lib/time.js";
import { baileysLogger, errorMessage, log } from "../log.js";
import { extractContent, type RawMessageContent } from "./content.js";
import { jidToPhone, normalizeChatJid } from "./jid.js";
import {
  SendError,
  type IncomingMessage,
  type ProviderState,
  type ReceiptStatus,
  type ReceiptUpdate,
  type SendOptions,
  type WhatsAppProvider,
} from "./provider.js";

// proto.WebMessageInfo.Status: 2 SERVER_ACK, 3 DELIVERY_ACK, 4 READ, 5 PLAYED.
const RECEIPTS: Record<number, ReceiptStatus> = { 2: "SENT", 3: "DELIVERED", 4: "READ", 5: "READ" };

/** Audios recientes que se pueden descargar para transcribir (en memoria; nunca se guardan en disco). */
const AUDIO_CACHE_MAX = 100;
const AUDIO_CACHE_TTL_MS = 15 * 60 * 1000;

/** Pendientes entregados al reconectar ("append"): se guardan si tienen menos de 24 h. */
const APPEND_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const statusCodeOf = (error: unknown): number | undefined => (error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;

export class BaileysProvider implements WhatsAppProvider {
  private sock: WASocket | undefined;
  private state: ProviderState = { status: "DISCONNECTED", phoneE164: null, qr: null, lastError: null };
  /** true cuando la desconexión la pidió una persona: no se reconecta solo. */
  private manualStop = false;
  private reconnectAttempts = 0;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private messageHandler?: (message: IncomingMessage) => Promise<void>;
  private receiptHandler?: (update: ReceiptUpdate) => Promise<void>;
  private stateHandler?: (state: ProviderState) => Promise<void>;
  private readonly audioCache = new Map<string, { message: WAMessage; at: number }>();

  constructor(private readonly options: { sessionDir: string; qrTerminal: boolean }) {}

  onMessage(handler: (message: IncomingMessage) => Promise<void>) {
    this.messageHandler = handler;
  }
  onReceipt(handler: (update: ReceiptUpdate) => Promise<void>) {
    this.receiptHandler = handler;
  }
  onStateChange(handler: (state: ProviderState) => Promise<void>) {
    this.stateHandler = handler;
  }
  getState() {
    return this.state;
  }

  private setState(patch: Partial<ProviderState>) {
    this.state = { ...this.state, ...patch };
    if (this.state.status !== "QR_PENDING") this.state.qr = null;
    this.stateHandler?.(this.state).catch((error) => log.error({ err: errorMessage(error) }, "no se pudo guardar el estado de WhatsApp"));
  }

  async connect(): Promise<void> {
    this.manualStop = false;
    clearTimeout(this.reconnectTimer);
    this.setState({ status: "CONNECTING", lastError: null });
    await mkdir(this.options.sessionDir, { recursive: true, mode: 0o700 });
    const { state, saveCreds } = await useMultiFileAuthState(this.options.sessionDir);

    // Versión del protocolo de WhatsApp Web: la publicada por Baileys; si no se puede consultar, la incluida.
    let version: [number, number, number] | undefined;
    try {
      version = (await fetchLatestBaileysVersion()).version as [number, number, number];
    } catch {
      version = undefined;
    }

    const sock = makeWASocket({
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, baileysLogger) },
      logger: baileysLogger,
      browser: Browsers.ubuntu("Rotiseria Panel"),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
      ...(version ? { version } : {}),
    });
    this.sock = sock;

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", (update) => {
      if (this.sock !== sock) return;
      if (update.qr) {
        this.setState({ status: "QR_PENDING", qr: update.qr });
        if (this.options.qrTerminal) qrcodeTerminal.generate(update.qr, { small: true });
        log.info("QR nuevo disponible para vincular WhatsApp");
      }
      if (update.connection === "open") {
        this.reconnectAttempts = 0;
        this.setState({ status: "CONNECTED", phoneE164: jidToPhone(sock.user?.id), lastError: null });
        log.info("WhatsApp conectado");
      }
      if (update.connection === "close") {
        const code = statusCodeOf(update.lastDisconnect?.error);
        this.sock = undefined;
        if (this.manualStop) {
          this.setState({ status: "DISCONNECTED" });
          return;
        }
        if (code === DisconnectReason.loggedOut) {
          log.warn("WhatsApp cerró la sesión del dispositivo: hace falta vincular de nuevo con un QR");
          void this.resetSessionAndReconnect("La sesión se cerró desde el teléfono. Escaneá el QR nuevo.");
          return;
        }
        const delay = code === DisconnectReason.restartRequired ? 0 : backoffMs(++this.reconnectAttempts, 2000, 60_000);
        this.setState({ status: "CONNECTING", lastError: `Conexión cerrada (código ${code ?? "?"}). Reintentando…` });
        log.warn({ code, delayMs: delay }, "conexión de WhatsApp cerrada; se reconecta");
        this.reconnectTimer = setTimeout(() => void this.connect().catch((error) => this.failConnect(error)), delay);
      }
    });

    sock.ev.on("messages.upsert", ({ messages, type, requestId }) => {
      // "notify" = tiempo real; "append" = pendientes que WhatsApp entrega al reconectar (también llegan así los que
      // se recibieron con el bot apagado). Del "append" solo se toman los recientes: el historial viejo no se importa.
      // Un mensaje repetido no se duplica (external_id único).
      for (const message of messages) {
        const timestamp = new Date(Number(message.messageTimestamp ?? Date.now() / 1000) * 1000);
        const chatJid = normalizeChatJid(message.key.remoteJid);
        const content = extractContent(message.message as RawMessageContent | null | undefined);
        const recent = Date.now() - timestamp.getTime() <= APPEND_MAX_AGE_MS;
        if ((type !== "notify" && !(type === "append" && recent)) || !chatJid || !content || !message.key.id) {
          // Solo metadatos (nunca número, nombre ni texto) para diagnosticar mensajes que no se guardan.
          log.debug(
            {
              upsertType: type,
              jidKind: message.key.remoteJid?.split("@")[1] ?? null,
              stubType: message.messageStubType ?? null,
              stubReason: message.messageStubParameters?.[0]?.slice(0, 60) ?? null,
              hasContent: Boolean(content),
              fromMe: Boolean(message.key.fromMe),
              recent,
              viaPhoneResend: Boolean(requestId),
            },
            "mensaje de WhatsApp no guardado",
          );
          continue;
        }
        const rawAudio = !message.key.fromMe ? (message.message as RawMessageContent | null | undefined)?.audioMessage : null;
        if (rawAudio) this.rememberAudio(message.key.id, message);
        const incoming: IncomingMessage = {
          externalId: message.key.id,
          chatJid,
          phoneJid: normalizeChatJid(message.key.senderPn),
          fromMe: Boolean(message.key.fromMe),
          profileName: message.key.fromMe ? null : (message.pushName?.trim().slice(0, 100) || null),
          type: content.type,
          body: content.body,
          timestamp,
          ...(rawAudio ? { audio: { seconds: rawAudio.seconds ?? null, mimetype: rawAudio.mimetype ?? null } } : {}),
        };
        log.debug({ upsertType: type, jidKind: chatJid.split("@")[1], fromMe: incoming.fromMe, viaPhoneResend: Boolean(requestId), type: content.type }, "mensaje de WhatsApp recibido");
        this.messageHandler?.(incoming).catch((error) => log.error({ err: errorMessage(error) }, "no se pudo guardar un mensaje entrante"));
      }
    });

    sock.ev.on("messages.update", (updates) => {
      for (const { key, update } of updates) {
        const status = update.status == null ? undefined : RECEIPTS[update.status];
        if (!key.fromMe || !key.id || !status) continue;
        this.receiptHandler?.({ externalId: key.id, status }).catch((error) => log.error({ err: errorMessage(error) }, "no se pudo guardar un acuse"));
      }
    });
  }

  private failConnect(error: unknown) {
    this.setState({ status: "DISCONNECTED", lastError: `No se pudo conectar: ${errorMessage(error)}` });
    this.reconnectTimer = setTimeout(() => void this.connect().catch((e) => this.failConnect(e)), backoffMs(++this.reconnectAttempts, 5000, 60_000));
  }

  private async clearSession() {
    // El directorio es el punto de montaje del volumen: se borra su contenido, no la carpeta.
    const entries = await readdir(this.options.sessionDir).catch(() => [] as string[]);
    await Promise.all(entries.map((entry) => rm(path.join(this.options.sessionDir, entry), { recursive: true, force: true })));
  }

  private async resetSessionAndReconnect(message: string) {
    await this.clearSession();
    this.setState({ status: "LOGGED_OUT", phoneE164: null, lastError: message });
    // Se vuelve a iniciar para generar un QR nuevo y poder vincular otra vez.
    this.reconnectTimer = setTimeout(() => void this.connect().catch((error) => this.failConnect(error)), 3000);
  }

  async disconnect(): Promise<void> {
    this.manualStop = true;
    clearTimeout(this.reconnectTimer);
    const sock = this.sock;
    this.sock = undefined;
    sock?.end(undefined);
    this.setState({ status: "DISCONNECTED", lastError: null });
  }

  async logout(): Promise<void> {
    this.manualStop = true;
    clearTimeout(this.reconnectTimer);
    const sock = this.sock;
    this.sock = undefined;
    try {
      await sock?.logout();
    } catch (error) {
      log.warn({ err: errorMessage(error) }, "logout de WhatsApp con error; se borra la sesión local igual");
    }
    await this.clearSession();
    this.setState({ status: "LOGGED_OUT", phoneE164: null, lastError: null });
    log.info("sesión de WhatsApp cerrada por el administrador");
    await this.connect();
  }

  private rememberAudio(id: string, message: WAMessage) {
    const now = Date.now();
    for (const [key, entry] of this.audioCache) if (now - entry.at > AUDIO_CACHE_TTL_MS || this.audioCache.size >= AUDIO_CACHE_MAX) this.audioCache.delete(key);
    this.audioCache.set(id, { message, at: now });
  }

  async downloadAudio(externalId: string): Promise<Buffer | null> {
    const entry = this.audioCache.get(externalId);
    this.audioCache.delete(externalId);
    if (!entry || !this.sock) return null;
    const sock = this.sock;
    return (await downloadMediaMessage(entry.message, "buffer", {}, { logger: baileysLogger, reuploadRequest: sock.updateMediaMessage })) as Buffer;
  }

  newMessageId(): string {
    return generateMessageIDV2(this.sock?.user?.id);
  }

  private connectedSocket(): WASocket {
    if (!this.sock || this.state.status !== "CONNECTED") throw new SendError("WhatsApp no está conectado", "retryable");
    return this.sock;
  }

  async resolvePhone(phoneE164: string): Promise<string | null> {
    const sock = this.connectedSocket();
    try {
      const [result] = (await sock.onWhatsApp(`${phoneE164.slice(1)}@s.whatsapp.net`)) ?? [];
      return result?.exists ? (normalizeChatJid(result.jid) ?? null) : null;
    } catch (error) {
      throw new SendError(`No se pudo verificar el número: ${errorMessage(error)}`, "retryable");
    }
  }

  async sendText(jid: string, text: string, options: SendOptions): Promise<void> {
    let sock = this.connectedSocket();
    // "Escribiendo…" unos segundos antes de enviar (que no parezca un bot).
    try {
      await sock.sendPresenceUpdate("composing", jid);
      await sleep(options.typingMs);
      await sock.sendPresenceUpdate("paused", jid);
    } catch (error) {
      throw new SendError(`No se pudo preparar el envío: ${errorMessage(error)}`, "retryable");
    }
    sock = this.connectedSocket();
    try {
      await sock.sendMessage(jid, { text }, { messageId: options.messageId });
    } catch (error) {
      // Ya se entregó el mensaje al socket: pudo haber salido. Lo decide una persona (o un acuse posterior).
      throw new SendError(`Envío sin confirmar: ${errorMessage(error)}`, "uncertain");
    }
  }
}
