import "server-only";
import { withTransaction } from "@/lib/db/pool";
import { insertAudit } from "@/lib/repositories/audit";
import { getAiSettings, updateAiSettings, type AiSettings } from "@/lib/repositories/ai";

/** Interruptor general y límite de gasto de la IA. Solo ADMIN (`ai:configure`). Queda en auditoría. */
export async function saveAiSettings(input: { enabled: boolean; dailyBudgetMicros: number }, actorId: number): Promise<AiSettings> {
  await withTransaction(async (client) => {
    const before = await getAiSettings(client);
    await updateAiSettings(input, actorId, client);
    await insertAudit(
      {
        actorUserId: actorId,
        action: "ai.settings",
        entityType: "ai_settings",
        entityId: 1,
        before: { enabled: before.enabled, dailyBudgetMicros: before.dailyBudgetMicros },
        after: input,
      },
      client,
    );
  });
  return getAiSettings();
}
