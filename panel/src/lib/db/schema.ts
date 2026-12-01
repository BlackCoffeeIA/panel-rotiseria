import "server-only";
import { REQUIRED_SCHEMA_VERSION } from "@/lib/config";
import { query } from "@/lib/db/pool";
import { Errors } from "@/lib/errors";

let schemaOk = false;

export async function getSchemaVersion(): Promise<string | null> {
  const result = await query<{ version: string | null }>("SELECT max(version) AS version FROM schema_migrations");
  return result.rows[0]?.version ?? null;
}

/**
 * Verifica que la base tenga aplicadas las migraciones que necesita el panel.
 * El panel nunca migra: si falta algo, responde 503 hasta que se ejecute `migrate`.
 * El resultado positivo se recuerda durante la vida del proceso.
 */
export async function assertSchemaVersion(): Promise<void> {
  if (schemaOk) return;
  const current = await getSchemaVersion();
  if (current === null || current < REQUIRED_SCHEMA_VERSION) {
    throw Errors.schemaOutdated(current, REQUIRED_SCHEMA_VERSION);
  }
  schemaOk = true;
}
