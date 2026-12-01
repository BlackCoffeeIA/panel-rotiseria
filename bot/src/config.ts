// Configuración del bot desde variables de entorno (documentadas en .env.example).

export interface BotConfig {
  appEnv: string;
  /** Carpeta de la sesión de Baileys (volumen dedicado; nunca en Git ni logs). */
  sessionDir: string;
  /** Mostrar el QR también en la terminal (solo depuración local). */
  qrTerminal: boolean;
  /** Interruptor general de avisos de pedidos. Qué avisos se mandan se elige en Configuración (plantillas activas). */
  notificationsEnabled: boolean;
  /** Eventos más viejos que esto no generan avisos (p. ej. pendientes acumulados antes de encender el bot). */
  notifyMaxAgeMinutes: number;
  /** null = sin restricción. Fuera de producción siempre hay lista (vacía = no se envía nada). */
  sendAllowlist: ReadonlySet<string> | null;
  /** Espera al azar antes de cada envío, mostrando "escribiendo…" (parecer humano). */
  sendDelayMinMs: number;
  sendDelayMaxMs: number;
  maxSendAttempts: number;
  streamKey: string;
  deadStreamKey: string;
  ai: AiConfig;
}

/** IA. Además de estar lista acá, un ADMIN debe activarla en el panel (ai_settings.enabled). */
export interface AiConfig {
  enabled: boolean;
  /** Clave del proveedor de IA. Nunca se loguea ni se guarda en la base. */
  apiKey: string;
  /**
   * URL base de un proveedor compatible con la API de OpenAI (Gemini, DeepSeek, Groq, OpenRouter, Ollama…).
   * Vacía = OpenAI. Cada instalación usa su propio proveedor y su propia clave.
   */
  baseUrl: string;
  model: string;
  /** Solo para modelos de razonamiento (p. ej. "low"); vacío = no se envía. */
  reasoningEffort: string;
  transcribeModel: string;
  /** Precios en USD para estimar el gasto (por millón de tokens / por minuto de audio). */
  priceInputPerMTok: number;
  priceOutputPerMTok: number;
  priceTranscribePerMin: number;
  maxRepliesPerConversationPerDay: number;
  timeoutMs: number;
  /** Espera tras el último mensaje del cliente antes de responder (junta mensajes seguidos). */
  debounceMs: number;
  panelUrl: string;
  internalToken: string;
}

/** Motivo por el que la IA no puede funcionar, o null si está lista. Nunca incluye la clave. */
export function aiIssue(ai: AiConfig): string | null {
  if (!ai.enabled) return "AI_ENABLED no está en true.";
  if (!ai.apiKey) return "Falta OPENAI_API_KEY.";
  if (ai.baseUrl && !isAllowedBaseUrl(ai.baseUrl)) {
    return "OPENAI_BASE_URL inválida: tiene que empezar con https:// (http:// solo para un servidor local o de la red interna, p. ej. Ollama).";
  }
  if (!ai.model) return "Falta OPENAI_MODEL.";
  if (ai.priceInputPerMTok <= 0 || ai.priceOutputPerMTok <= 0) return "Faltan los precios del modelo (AI_PRICE_INPUT/OUTPUT_USD_PER_MTOK) para controlar el gasto.";
  if (ai.internalToken.length < 32) return "Falta BOT_INTERNAL_TOKEN (32 caracteres o más) para consultar el panel.";
  return null;
}

/** Transcribir audios necesita además un modelo de transcripción (no todos los proveedores tienen) y su precio por minuto. */
export function transcriptionIssue(ai: AiConfig): string | null {
  if (aiIssue(ai)) return aiIssue(ai);
  if (!ai.transcribeModel) return "Sin OPENAI_TRANSCRIBE_MODEL: los audios no se transcriben.";
  return ai.priceTranscribePerMin > 0 ? null : "Falta AI_PRICE_TRANSCRIBE_USD_PER_MIN.";
}

/**
 * La clave viaja en cada pedido: fuera de la máquina o de la red interna solo por https. http se acepta para
 * localhost, host.docker.internal, nombres sin punto ni IPv6 (servicios de Docker) e IPs privadas.
 */
function isAllowedBaseUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  if (url.protocol !== "http:") return false;
  const host = url.hostname;
  return (
    host === "localhost" ||
    host === "[::1]" ||
    host === "host.docker.internal" ||
    !/[.:]/.test(host) ||
    /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(host)
  );
}

/** Precio decimal no negativo ("0.25"); inválido = 0 (la IA queda sin poder arrancar). */
function price(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 && parsed < 1000 ? parsed : 0;
}

function int(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

const bool = (value: string | undefined, fallback: boolean) => (value === undefined || value === "" ? fallback : value === "true");

/** "+5491123456789, 11 2345 6789" → solo los que ya están en E.164 (se validan; el resto se ignora). */
function parseAllowlist(value: string | undefined): Set<string> {
  return new Set(
    (value ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter((item) => /^\+[1-9][0-9]{7,14}$/.test(item)),
  );
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): BotConfig {
  const appEnv = env.APP_ENV ?? "production";
  const allowlist = parseAllowlist(env.WHATSAPP_SEND_ALLOWLIST);
  const delayMin = int(env.WHATSAPP_SEND_DELAY_MIN_MS, 2000, 0, 60_000);
  const delayMax = Math.max(delayMin, int(env.WHATSAPP_SEND_DELAY_MAX_MS, 4000, 0, 60_000));
  const baseUrl = (env.OPENAI_BASE_URL ?? "").trim().replace(/\/+$/, "");
  return {
    appEnv,
    sessionDir: env.WHATSAPP_SESSION_DIR || "/app/session",
    qrTerminal: bool(env.WHATSAPP_QR_TERMINAL, false),
    notificationsEnabled: bool(env.WHATSAPP_NOTIFICATIONS_ENABLED, false),
    notifyMaxAgeMinutes: int(env.WHATSAPP_NOTIFY_MAX_AGE_MINUTES, 30, 1, 24 * 60),
    // En producción la lista es opcional; en cualquier otro entorno es obligatoria (vacía = no se envía nada).
    sendAllowlist: appEnv === "production" && allowlist.size === 0 ? null : allowlist,
    sendDelayMinMs: delayMin,
    sendDelayMaxMs: delayMax,
    maxSendAttempts: int(env.WHATSAPP_MAX_SEND_ATTEMPTS, 5, 1, 20),
    streamKey: env.EVENTS_STREAM_KEY || "lc:events",
    deadStreamKey: env.EVENTS_DEAD_STREAM_KEY || "lc:events:dead",
    ai: {
      enabled: bool(env.AI_ENABLED, false),
      apiKey: (env.OPENAI_API_KEY ?? "").trim(),
      baseUrl,
      model: (env.OPENAI_MODEL ?? "").trim(),
      reasoningEffort: (env.OPENAI_REASONING_EFFORT ?? "").trim(),
      // Con otro proveedor no se supone un modelo de OpenAI: sin OPENAI_TRANSCRIBE_MODEL los audios no se transcriben.
      transcribeModel: (env.OPENAI_TRANSCRIBE_MODEL ?? "").trim() || (baseUrl ? "" : "gpt-4o-mini-transcribe"),
      priceInputPerMTok: price(env.AI_PRICE_INPUT_USD_PER_MTOK),
      priceOutputPerMTok: price(env.AI_PRICE_OUTPUT_USD_PER_MTOK),
      priceTranscribePerMin: price(env.AI_PRICE_TRANSCRIBE_USD_PER_MIN),
      maxRepliesPerConversationPerDay: int(env.AI_MAX_REPLIES_PER_CONVERSATION_PER_DAY, 40, 1, 500),
      timeoutMs: int(env.AI_TIMEOUT_MS, 30_000, 5_000, 120_000),
      debounceMs: int(env.AI_DEBOUNCE_MS, 4_000, 0, 30_000),
      panelUrl: (env.PANEL_INTERNAL_URL ?? "").trim().replace(/\/+$/, "") || "http://panel:3000",
      internalToken: (env.BOT_INTERNAL_TOKEN ?? "").trim(),
    },
  };
}
