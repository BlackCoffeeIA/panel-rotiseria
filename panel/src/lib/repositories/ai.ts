import "server-only";
import { query, type Queryable } from "@/lib/db/pool";

const iso = (value: Date | null) => (value ? new Date(value).toISOString() : null);

/** Inicio del día de hoy en hora argentina (el límite de gasto es diario). */
const TODAY_AR = "date_trunc('day', now() AT TIME ZONE 'America/Argentina/Buenos_Aires') AT TIME ZONE 'America/Argentina/Buenos_Aires'";

export interface AiSettings {
  enabled: boolean;
  dailyBudgetMicros: number;
  /** Lo que informó el bot al arrancar. */
  bot: { model: string | null; ready: boolean; issue: string | null; reportedAt: string | null };
  today: { costMicros: number; replies: number; handoffs: number; transcriptions: number; errors: number };
}

export async function getAiSettings(db?: Queryable): Promise<AiSettings> {
  const result = await query<{
    enabled: boolean;
    daily_budget_micros: string;
    bot_model: string | null;
    bot_ai_ready: boolean;
    bot_ai_issue: string | null;
    bot_reported_at: Date | null;
    cost: string;
    replies: string;
    handoffs: string;
    transcriptions: string;
    errors: string;
  }>(
    `SELECT s.enabled, s.daily_budget_micros, s.bot_model, s.bot_ai_ready, s.bot_ai_issue, s.bot_reported_at,
            coalesce(sum(r.cost_micros), 0) AS cost,
            count(*) FILTER (WHERE r.outcome = 'REPLIED') AS replies,
            count(*) FILTER (WHERE r.outcome = 'HANDOFF') AS handoffs,
            count(*) FILTER (WHERE r.outcome = 'TRANSCRIBED') AS transcriptions,
            count(*) FILTER (WHERE r.outcome IN ('ERROR', 'BLOCKED')) AS errors
       FROM ai_settings s
       LEFT JOIN ai_runs r ON r.created_at >= ${TODAY_AR}
      WHERE s.id = 1
      GROUP BY s.id`,
    [],
    db,
  );
  const row = result.rows[0]!;
  return {
    enabled: row.enabled,
    dailyBudgetMicros: Number(row.daily_budget_micros),
    bot: { model: row.bot_model, ready: row.bot_ai_ready, issue: row.bot_ai_issue, reportedAt: iso(row.bot_reported_at) },
    today: {
      costMicros: Number(row.cost),
      replies: Number(row.replies),
      handoffs: Number(row.handoffs),
      transcriptions: Number(row.transcriptions),
      errors: Number(row.errors),
    },
  };
}

export async function updateAiSettings(input: { enabled: boolean; dailyBudgetMicros: number }, userId: number, db: Queryable): Promise<void> {
  await query("UPDATE ai_settings SET enabled = $1, daily_budget_micros = $2, updated_by = $3 WHERE id = 1", [
    input.enabled,
    input.dailyBudgetMicros,
    userId,
  ], db);
}
