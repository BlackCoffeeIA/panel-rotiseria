import "server-only";
import { query, type Queryable } from "@/lib/db/pool";

/**
 * Registra una acción en audit_log. before/after deben ser resúmenes sin datos sensibles
 * (nunca contraseñas, tokens ni más datos personales de los necesarios).
 */
export async function insertAudit(
  input: {
    actorUserId: number | null;
    action: string;
    entityType: string;
    entityId: number | string;
    before?: unknown;
    after?: unknown;
  },
  db?: Queryable,
): Promise<void> {
  await query(
    `INSERT INTO audit_log (actor_user_id, actor_type, action, entity_type, entity_id, before_data, after_data)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      input.actorUserId,
      input.actorUserId ? "USER" : "SYSTEM",
      input.action,
      input.entityType,
      String(input.entityId),
      input.before === undefined ? null : JSON.stringify(input.before),
      input.after === undefined ? null : JSON.stringify(input.after),
    ],
    db,
  );
}
