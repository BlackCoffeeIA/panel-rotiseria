import type { Redis } from "ioredis";
import { withTransaction } from "../db.js";
import { backoffMs, sleep } from "../lib/time.js";
import { errorMessage, log } from "../log.js";
import { lockPendingEvents, markEventsPublished, postponeEvents } from "../repositories/outbox.js";

const BATCH = 100;
/** Los streams se recortan: la verdad está en Postgres. */
const STREAM_MAXLEN = "10000";

/**
 * Publica en Redis Streams los eventos PENDING del outbox y los marca PUBLISHED, en la misma transacción
 * que los bloquea. Si Redis falla, quedan PENDING con reintento posterior. Si Redis aceptó pero la base no
 * confirmó, el evento se vuelve a publicar: los consumidores son idempotentes.
 */
export async function dispatchOnce(redis: Redis, streamKey: string): Promise<number> {
  return withTransaction(async (client) => {
    const events = await lockPendingEvents(BATCH, client);
    if (events.length === 0) return 0;
    const ids = events.map((event) => event.id);
    try {
      const pipeline = redis.multi();
      for (const event of events) {
        pipeline.xadd(
          streamKey, "MAXLEN", "~", STREAM_MAXLEN, "*",
          "eventId", String(event.id),
          "type", event.eventType,
          "aggregateId", String(event.aggregateId),
          "payload", JSON.stringify(event.payload),
          "createdAt", event.createdAt.toISOString(),
        );
      }
      const results = await pipeline.exec();
      const failed = results?.find(([error]) => error);
      if (!results || failed) throw failed?.[0] ?? new Error("Redis no respondió");
      await markEventsPublished(ids, client);
      return events.length;
    } catch (error) {
      const attempts = Math.max(...events.map((event) => event.attempts)) + 1;
      await postponeEvents(ids, `Redis: ${errorMessage(error)}`, backoffMs(attempts, 2000, 60_000), client);
      log.warn({ count: ids.length, err: errorMessage(error) }, "no se pudieron publicar eventos; quedan pendientes");
      return 0;
    }
  });
}

export async function runDispatcher(redis: Redis, streamKey: string, signal: AbortSignal, onPublished: () => void): Promise<void> {
  while (!signal.aborted) {
    let published = 0;
    try {
      published = await dispatchOnce(redis, streamKey);
      if (published > 0) onPublished();
    } catch (error) {
      log.error({ err: errorMessage(error) }, "error del despachador (base de datos); se reintenta");
    }
    if (published < BATCH) await sleep(1000, signal);
  }
}
