import { Redis } from "ioredis";
import { log } from "./log.js";

/**
 * Conexión a Redis. Sin cola offline: si Redis está caído, los comandos fallan enseguida y los eventos
 * quedan PENDING en Postgres (la fuente de verdad) hasta que vuelva.
 * Las lecturas bloqueantes (XREADGROUP BLOCK) usan una conexión propia por consumidor.
 */
export function createRedis(name: string): Redis {
  const redis = new Redis({
    host: process.env.REDIS_HOST ?? "redis",
    port: Number(process.env.REDIS_PORT ?? 6379),
    password: process.env.REDIS_PASSWORD || undefined,
    db: Number(process.env.REDIS_DB ?? 0),
    connectionName: `bot:${name}`,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    retryStrategy: (times) => Math.min(times * 500, 5000),
  });
  let warned = false;
  redis.on("error", (error) => {
    if (!warned) log.warn({ conn: name, err: error.message }, "Redis no disponible; se reintenta en segundo plano");
    warned = true;
  });
  redis.on("ready", () => {
    if (warned) log.info({ conn: name }, "Redis disponible de nuevo");
    warned = false;
  });
  return redis;
}
