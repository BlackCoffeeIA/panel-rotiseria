import { writeFile } from "node:fs/promises";
import { sleep } from "../lib/time.js";
import { errorMessage, log } from "../log.js";
import { heartbeat, saveConnectionState, takeRequestedAction } from "../repositories/messaging.js";
import type { WhatsAppProvider } from "../whatsapp/provider.js";

/** Archivo que mira el HEALTHCHECK del contenedor (el bot no expone puertos). */
export const ALIVE_FILE = "/tmp/bot-alive";

/** Señal de vida cada 5 s: en la base (la lee el panel) y en un archivo local (healthcheck de Docker). */
export async function runHeartbeat(signal: AbortSignal): Promise<void> {
  while (!signal.aborted) {
    try {
      await heartbeat();
      await writeFile(ALIVE_FILE, String(Date.now()));
    } catch (error) {
      log.warn({ err: errorMessage(error) }, "no se pudo registrar la señal de vida");
    }
    await sleep(5000, signal);
  }
}

/** Órdenes del panel: se consultan cada ~2 s en `whatsapp_connection_state`. */
export async function runCommandPoller(provider: WhatsAppProvider, signal: AbortSignal): Promise<void> {
  while (!signal.aborted) {
    try {
      const action = await takeRequestedAction();
      if (action === "LOGOUT") {
        log.info("orden del panel: cerrar sesión de WhatsApp");
        await provider.logout();
      } else if (action === "RECONNECT") {
        log.info("orden del panel: reconectar WhatsApp");
        await provider.disconnect();
        await provider.connect();
      }
    } catch (error) {
      log.error({ err: errorMessage(error) }, "error ejecutando una orden del panel");
    }
    await sleep(2000, signal);
  }
}

export function persistStateChanges(provider: WhatsAppProvider): void {
  provider.onStateChange((state) => saveConnectionState(state));
}
