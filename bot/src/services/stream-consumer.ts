import type { Redis } from "ioredis";
import { sleep } from "../lib/time.js";
import { errorMessage, log } from "../log.js";

export interface StreamEvent {
  entryId: string;
  eventId: number;
  type: string;
  aggregateId: number;
  payload: Record<string, unknown>;
  createdAt: Date;
}

type RawEntry = [id: string, fields: string[]];

function parseEntry([entryId, fields]: RawEntry): StreamEvent {
  const map = new Map<string, string>();
  for (let i = 0; i + 1 < fields.length; i += 2) map.set(fields[i]!, fields[i + 1]!);
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(map.get("payload") ?? "{}") as Record<string, unknown>;
  } catch {
    payload = {};
  }
  return {
    entryId,
    eventId: Number(map.get("eventId")),
    type: map.get("type") ?? "",
    aggregateId: Number(map.get("aggregateId")),
    payload,
    createdAt: new Date(map.get("createdAt") ?? Date.now()),
  };
}

export async function ensureGroup(redis: Redis, stream: string, group: string): Promise<void> {
  try {
    // Desde el principio del stream ("0"): los consumidores son idempotentes y los avisos viejos se descartan por antigüedad.
    await redis.xgroup("CREATE", stream, group, "0", "MKSTREAM");
  } catch (error) {
    if (!errorMessage(error).includes("BUSYGROUP")) throw error;
  }
}

export interface ConsumerOptions {
  redis: Redis;
  stream: string;
  deadStream: string;
  group: string;
  consumer: string;
  handle: (event: StreamEvent) => Promise<void>;
  signal: AbortSignal;
  /** Entregas máximas antes de mandar el evento al stream de descartados (DLQ). */
  maxDeliveries?: number;
  /** Tiempo sin confirmar tras el cual otro ciclo reclama la entrada (consumidor caído). */
  claimIdleMs?: number;
  blockMs?: number;
}

/**
 * Consumidor de Redis Streams: XREADGROUP → procesa → XACK. Si el procesamiento falla, la entrada queda
 * pendiente y se recupera con XAUTOCLAIM; tras `maxDeliveries` entregas va al stream de descartados.
 */
export async function runConsumer(options: ConsumerOptions): Promise<void> {
  const { redis, stream, group, consumer, signal } = options;
  const maxDeliveries = options.maxDeliveries ?? 5;
  const claimIdleMs = options.claimIdleMs ?? 60_000;
  let groupReady = false;

  const process = async (raw: RawEntry, deliveries: number) => {
    const event = parseEntry(raw);
    if (deliveries > maxDeliveries) {
      await redis.xadd(options.deadStream, "MAXLEN", "~", "10000", "*", "group", group, "entryId", event.entryId, "eventId", String(event.eventId), "type", event.type);
      await redis.xack(stream, group, event.entryId);
      log.error({ group, eventId: event.eventId, type: event.type }, "evento descartado tras demasiados intentos (DLQ)");
      return;
    }
    try {
      await options.handle(event);
      await redis.xack(stream, group, event.entryId);
    } catch (error) {
      log.warn({ group, eventId: event.eventId, type: event.type, err: errorMessage(error) }, "error procesando evento; queda pendiente");
    }
  };

  while (!signal.aborted) {
    try {
      if (!groupReady) {
        await ensureGroup(redis, stream, group);
        groupReady = true;
      }
      // Recuperar entradas abandonadas (consumidor caído o error previo).
      const claimed = (await redis.xautoclaim(stream, group, consumer, claimIdleMs, "0-0", "COUNT", 20)) as [string, RawEntry[], string[]];
      for (const entry of claimed[1] ?? []) {
        if (!entry) continue;
        const pending = (await redis.xpending(stream, group, entry[0], entry[0], 1)) as [string, string, number, number][];
        await process(entry, pending[0]?.[3] ?? 1);
      }
      const response = (await redis.xreadgroup(
        "GROUP", group, consumer, "COUNT", 20, "BLOCK", options.blockMs ?? 5000, "STREAMS", stream, ">",
      )) as [string, RawEntry[]][] | null;
      for (const [, entries] of response ?? []) {
        for (const entry of entries) await process(entry, 1);
      }
    } catch (error) {
      if (signal.aborted) break;
      if (errorMessage(error).includes("NOGROUP")) groupReady = false;
      log.warn({ group, err: errorMessage(error) }, "consumidor sin Redis; se reintenta");
      await sleep(2000, signal);
    }
  }
}
