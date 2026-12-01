import { query, type Queryable } from "../db.js";

export interface OutboxEvent {
  id: number;
  eventType: string;
  aggregateType: string;
  aggregateId: number;
  payload: Record<string, unknown>;
  createdAt: Date;
  attempts: number;
}

/** Toma eventos PENDING vencidos con bloqueo (FOR UPDATE SKIP LOCKED): dentro de la transacción del llamador. */
export async function lockPendingEvents(limit: number, db: Queryable): Promise<OutboxEvent[]> {
  const result = await query<{
    id: string;
    event_type: string;
    aggregate_type: string;
    aggregate_id: string;
    payload: Record<string, unknown>;
    created_at: Date;
    attempts: number;
  }>(
    `SELECT id, event_type, aggregate_type, aggregate_id, payload, created_at, attempts
       FROM outbox_events
      WHERE status = 'PENDING' AND available_at <= now()
      ORDER BY id
      LIMIT $1
      FOR UPDATE SKIP LOCKED`,
    [limit],
    db,
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    eventType: row.event_type,
    aggregateType: row.aggregate_type,
    aggregateId: Number(row.aggregate_id),
    payload: row.payload,
    createdAt: row.created_at,
    attempts: row.attempts,
  }));
}

export async function markEventsPublished(ids: number[], db: Queryable): Promise<void> {
  await query(
    "UPDATE outbox_events SET status = 'PUBLISHED', published_at = now(), attempts = attempts + 1, last_error = NULL WHERE id = ANY($1::bigint[])",
    [ids],
    db,
  );
}

/** Redis no disponible: los eventos siguen PENDING y se reintentan más tarde (nunca se pierden). */
export async function postponeEvents(ids: number[], error: string, delayMs: number, db: Queryable): Promise<void> {
  await query(
    `UPDATE outbox_events
        SET attempts = attempts + 1, last_error = left($2, 1000),
            available_at = now() + make_interval(secs => $3::double precision / 1000)
      WHERE id = ANY($1::bigint[])`,
    [ids, error, delayMs],
    db,
  );
}
