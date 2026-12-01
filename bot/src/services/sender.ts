import type { BotConfig } from "../config.js";
import { getPool, withTransaction } from "../db.js";
import { backoffMs, randomBetween, sleep } from "../lib/time.js";
import { errorMessage, log } from "../log.js";
import {
  claimNextOutbound,
  hasDueOutbound,
  markOutboundFinal,
  markOutboundRetry,
  markOutboundSent,
  updateOutboundJid,
  type OutboundJob,
} from "../repositories/messaging.js";
import { jidToPhone } from "../whatsapp/jid.js";
import { SendError, type WhatsAppProvider } from "../whatsapp/provider.js";

/**
 * Envía la cola `outbound_messages` de a un mensaje por vez, con una espera al azar mostrando "escribiendo…"
 * (2–4 s por defecto). Redis solo "despierta" al envío; la verdad está en Postgres.
 *   - Error antes de enviar → reintento con espera creciente; agotados los intentos → DEAD.
 *   - Error durante el envío → UNCERTAIN: NO se reenvía solo (podría duplicarse). Un acuse posterior lo resuelve.
 *   - Fuera de producción solo se envía a WHATSAPP_SEND_ALLOWLIST; el resto queda SKIPPED.
 */
export class Sender {
  private wakeUp: (() => void) | null = null;

  constructor(
    private readonly provider: WhatsAppProvider,
    private readonly config: BotConfig,
  ) {}

  wake(): void {
    this.wakeUp?.();
  }

  /** Procesa un envío vencido. Devuelve false si no había nada que hacer (o WhatsApp no está conectado). */
  async processNext(): Promise<boolean> {
    if (this.provider.getState().status !== "CONNECTED") return false;
    if (!(await hasDueOutbound())) return false;
    const job = await withTransaction((client) => claimNextOutbound(() => this.provider.newMessageId(), client));
    if (!job) return false;

    const phone = jidToPhone(job.toJid);
    // Contactos "@lid" no traen número: se usa el que una persona confirmó al vincular el cliente.
    const allowlistPhone = phone ?? job.knownPhoneE164;
    if (this.config.sendAllowlist && (!allowlistPhone || !this.config.sendAllowlist.has(allowlistPhone))) {
      await withTransaction((client) =>
        markOutboundFinal(job, "SKIPPED", "No enviado: el número no está en la lista de permitidos (WHATSAPP_SEND_ALLOWLIST) de este entorno.", client),
      );
      log.info({ outboundId: job.id }, "envío omitido por la lista de permitidos");
      return true;
    }

    try {
      let jid = job.toJid;
      if (job.kind === "NOTIFICATION" && phone) {
        const resolved = await this.provider.resolvePhone(phone);
        if (!resolved) throw new SendError("El número no tiene WhatsApp.", "permanent");
        if (resolved !== jid) {
          jid = resolved;
          await updateOutboundJid(job.id, jid, getPool());
        }
      }
      const typingMs = randomBetween(this.config.sendDelayMinMs, this.config.sendDelayMaxMs);
      await this.provider.sendText(jid, job.body, { messageId: job.providerMessageId, typingMs });
      await withTransaction((client) => markOutboundSent(job, client));
      log.info({ outboundId: job.id, kind: job.kind, attempt: job.attempts }, "mensaje enviado");
    } catch (error) {
      await this.handleFailure(job, error);
    }
    return true;
  }

  private async handleFailure(job: OutboundJob, error: unknown): Promise<void> {
    const sendError = error instanceof SendError ? error : new SendError(errorMessage(error), "retryable");
    const message = sendError.message.slice(0, 300);
    await withTransaction(async (client) => {
      if (sendError.kind === "uncertain") {
        await markOutboundFinal(job, "UNCERTAIN", `${message} Revisá en WhatsApp si llegó antes de reenviarlo.`, client);
      } else if (sendError.kind === "permanent" || job.attempts >= job.maxAttempts) {
        await markOutboundFinal(job, "DEAD", sendError.kind === "permanent" ? message : `Sin éxito tras ${job.attempts} intentos: ${message}`, client);
      } else {
        await markOutboundRetry(job, message, backoffMs(job.attempts), client);
      }
    });
    log.warn({ outboundId: job.id, kind: sendError.kind, attempt: job.attempts, err: message }, "falla de envío");
  }

  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      let processed = false;
      try {
        processed = await this.processNext();
      } catch (error) {
        log.error({ err: errorMessage(error) }, "error en la cola de envíos; se reintenta");
      }
      if (!processed) {
        await new Promise<void>((resolve) => {
          this.wakeUp = resolve;
          void sleep(2000, signal).then(resolve);
        });
        this.wakeUp = null;
      }
    }
  }
}
