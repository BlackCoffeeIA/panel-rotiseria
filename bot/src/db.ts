import pg from "pg";
import { log } from "./log.js";

// Conexión con el rol de aplicación (sin DDL): PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE.
// BIGINT llega como string: los ids se convierten explícitamente en los repositorios.

export const REQUIRED_SCHEMA_VERSION = "0010";

export type Queryable = Pick<pg.Pool | pg.PoolClient, "query">;

let pool: pg.Pool | undefined;

export function getPool(): pg.Pool {
  if (!pool) {
    pool = new pg.Pool({ max: Number(process.env.PG_POOL_MAX ?? 5), idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000, application_name: "bot" });
    pool.on("error", (error) => log.error({ err: error.message }, "error en conexión ociosa de Postgres"));
  }
  return pool;
}

export async function closePool(): Promise<void> {
  await pool?.end();
  pool = undefined;
}

export async function query<T extends pg.QueryResultRow>(text: string, values: unknown[] = [], db: Queryable = getPool()) {
  return db.query<T>(text, values);
}

export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** El bot nunca migra: si falta una migración, se detiene con un mensaje claro. */
export async function assertSchemaVersion(): Promise<void> {
  const result = await query<{ version: string | null }>("SELECT max(version) AS version FROM schema_migrations");
  const current = result.rows[0]?.version ?? null;
  if (current === null || current < REQUIRED_SCHEMA_VERSION) {
    throw new Error(`La base está en la versión ${current ?? "(vacía)"} y el bot necesita ${REQUIRED_SCHEMA_VERSION}. Ejecutá: migrate up`);
  }
}
