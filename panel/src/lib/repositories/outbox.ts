import "server-only";
import { query, type Queryable } from "@/lib/db/pool";

/**
 * Inserta un evento en el outbox dentro de la transacción del llamador.
 * Idempotente por `idempotencyKey`: si ya existe, no inserta y devuelve false.
 * El payload lleva solo identificadores y estados, nunca datos personales.
 */
export async function insertOutboxEvent(
  event: {
    eventType: string;
    aggregateType: string;
    aggregateId: number;
    idempotencyKey: string;
    payload: Record<string, unknown>;
  },
  db: Queryable,
): Promise<boolean> {
  const result = await query(
    `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (idempotency_key) DO NOTHING`,
    [event.eventType, event.aggregateType, event.aggregateId, event.idempotencyKey, JSON.stringify(event.payload)],
    db,
  );
  return (result.rowCount ?? 0) > 0;
}

/** Cantidad de eventos pendientes de publicar (estado del sistema). */
export async function countPendingOutboxEvents(db?: Queryable): Promise<number> {
  const result = await query<{ n: string }>("SELECT count(*) AS n FROM outbox_events WHERE status = 'PENDING'", [], db);
  return Number(result.rows[0]!.n);
}
