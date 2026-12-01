import "server-only";
import pg from "pg";
import { Errors } from "@/lib/errors";

// La conexión se configura con PGHOST, PGPORT, PGUSER, PGPASSWORD y PGDATABASE
// (rol de aplicación sin DDL, ver db/README.md).

// BIGINT (int8) llega como string: los ids y centavos se convierten explícitamente en los repositorios.

const globalForPg = globalThis as unknown as { pgPool?: pg.Pool };

export function getPool(): pg.Pool {
  if (!globalForPg.pgPool) {
    const pool = new pg.Pool({
      max: Number(process.env.PG_POOL_MAX ?? 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      application_name: "panel",
    });
    // Un error en una conexión ociosa no debe tirar el proceso.
    pool.on("error", (error) => {
      console.error("[db] error en conexión ociosa:", error.message);
    });
    globalForPg.pgPool = pool;
  }
  return globalForPg.pgPool;
}

export type Queryable = Pick<pg.Pool | pg.PoolClient, "query">;

function isConnectionError(error: unknown): boolean {
  const code = (error as { code?: string })?.code ?? "";
  return ["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "57P03"].includes(code) || code.startsWith("08");
}

/** Ejecuta una consulta parametrizada. Los errores de conexión se traducen a 503. */
export async function query<T extends pg.QueryResultRow>(
  text: string,
  values: unknown[] = [],
  db: Queryable = getPool(),
): Promise<pg.QueryResult<T>> {
  try {
    return await db.query<T>(text, values);
  } catch (error) {
    if (isConnectionError(error)) throw Errors.dbUnavailable();
    throw error;
  }
}

/** Ejecuta `fn` dentro de una transacción. */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  let client: pg.PoolClient;
  try {
    client = await getPool().connect();
  } catch (error) {
    if (isConnectionError(error)) throw Errors.dbUnavailable();
    throw error;
  }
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
