// Punto de entrada del bot: WhatsApp (Baileys) + despachador del outbox + consumidores.
import { hostname } from "node:os";
import { AiAgent } from "./ai/agent.js";
import { OpenAiModel } from "./ai/openai-model.js";
import { HttpPanelClient } from "./ai/panel-client.js";
import { aiIssue, loadConfig } from "./config.js";
import { assertSchemaVersion, closePool } from "./db.js";
import { errorMessage, log } from "./log.js";
import { createRedis } from "./redis.js";
import { pendingAiConversations, reportAiStatus } from "./repositories/ai.js";
import { applyReceipt, recoverInterruptedSends, saveConnectionState } from "./repositories/messaging.js";
import { persistStateChanges, runCommandPoller, runHeartbeat } from "./services/connection.js";
import { runDispatcher } from "./services/dispatcher.js";
import { storeIncoming } from "./services/inbound.js";
import { handleOrderEvent } from "./services/notifier.js";
import { Sender } from "./services/sender.js";
import { runConsumer } from "./services/stream-consumer.js";
import { getPool } from "./db.js";
import { BaileysProvider } from "./whatsapp/baileys-provider.js";

async function main() {
  const config = loadConfig();
  await assertSchemaVersion();
  log.info(
    {
      env: config.appEnv,
      notifications: config.notificationsEnabled,
      allowlist: config.sendAllowlist === null ? "sin restricción" : `${config.sendAllowlist.size} número(s)`,
      delayMs: [config.sendDelayMinMs, config.sendDelayMaxMs],
    },
    "bot iniciando",
  );

  const recovered = await recoverInterruptedSends();
  if (recovered > 0) log.warn({ count: recovered }, "envíos interrumpidos marcados como inciertos (no se reenvían solos)");

  const controller = new AbortController();
  const { signal } = controller;
  const provider = new BaileysProvider({ sessionDir: config.sessionDir, qrTerminal: config.qrTerminal });
  const sender = new Sender(provider, config);

  // IA: lista solo si la configuración está completa; además un ADMIN debe activarla en el panel.
  const issue = aiIssue(config.ai);
  const agent = new AiAgent({
    config,
    model: issue ? null : new OpenAiModel(config.ai),
    panel: issue ? null : new HttpPanelClient(config.ai.panelUrl, config.ai.internalToken),
    wake: () => sender.wake(),
  });
  await reportAiStatus({ model: config.ai.model || null, ready: issue === null, issue });
  log.info({ ai: issue === null ? "lista (se activa desde el panel)" : issue, model: config.ai.model || null }, "estado de la IA");
  for (const conversationId of await pendingAiConversations(15)) agent.schedule(conversationId);

  persistStateChanges(provider);
  provider.onMessage(async (message) => {
    const stored = await storeIncoming(message);
    if (!stored || stored.direction !== "IN") return;
    if (message.audio) {
      // Se transcribe primero; la respuesta se programa después con el texto ya guardado.
      await agent.handleAudio({
        conversationId: stored.conversationId,
        messageId: stored.messageId,
        seconds: message.audio.seconds,
        mimetype: message.audio.mimetype,
        download: () => provider.downloadAudio(message.externalId),
      });
    }
    agent.schedule(stored.conversationId);
  });
  provider.onReceipt(async (update) => {
    await applyReceipt(update.externalId, update.status, getPool());
  });

  const control = createRedis("control");
  const senderStream = createRedis("sender");
  const notifierStream = createRedis("notifier");
  const consumerName = `bot-${hostname()}`;

  const tasks = [
    runHeartbeat(signal),
    runCommandPoller(provider, signal),
    runDispatcher(control, config.streamKey, signal, () => sender.wake()),
    sender.run(signal),
    runConsumer({
      redis: senderStream,
      stream: config.streamKey,
      deadStream: config.deadStreamKey,
      group: "sender",
      consumer: consumerName,
      signal,
      handle: async (event) => {
        if (event.type === "message.send_requested") sender.wake();
      },
    }),
    runConsumer({
      redis: notifierStream,
      stream: config.streamKey,
      deadStream: config.deadStreamKey,
      group: "notifier",
      consumer: consumerName,
      signal,
      handle: async (event) => {
        const result = await handleOrderEvent(event, config);
        if (result === "queued") sender.wake();
      },
    }),
  ];

  await provider.connect().catch((error) => log.error({ err: errorMessage(error) }, "no se pudo iniciar la conexión de WhatsApp; se reintenta"));

  let stopping = false;
  const shutdown = async (reason: string) => {
    if (stopping) return;
    stopping = true;
    log.info({ reason }, "bot deteniéndose");
    controller.abort();
    agent.stop();
    // Se cierra la conexión conservando la sesión (no hace falta un QR nuevo al volver).
    await provider.disconnect().catch(() => undefined);
    await saveConnectionState({ status: "DISCONNECTED", phoneE164: null, qr: null, lastError: null }).catch(() => undefined);
    await Promise.race([Promise.allSettled(tasks), new Promise((resolve) => setTimeout(resolve, 8000))]);
    for (const redis of [control, senderStream, notifierStream]) redis.disconnect();
    await closePool().catch(() => undefined);
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((error) => {
  log.fatal({ err: errorMessage(error) }, "el bot no pudo iniciar");
  process.exit(1);
});
