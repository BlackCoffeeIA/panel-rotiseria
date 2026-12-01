import "server-only";
import { Redis } from "ioredis";

const globalForRedis = globalThis as unknown as { redis?: Redis };

/**
 * Cliente Redis compartido. Configurado para fallar rápido si Redis no responde:
 * quien lo usa debe tener un respaldo (p. ej. el rate limit cae a PostgreSQL).
 */
export function getRedis(): Redis {
  if (!globalForRedis.redis) {
    const redis = new Redis({
      host: process.env.REDIS_HOST ?? "redis",
      port: Number(process.env.REDIS_PORT ?? 6379),
      password: process.env.REDIS_PASSWORD || undefined,
      db: Number(process.env.REDIS_DB ?? 0),
      lazyConnect: false,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2_000,
      commandTimeout: 1_500,
      retryStrategy: (times) => Math.min(times * 500, 5_000),
    });
    redis.on("error", (error) => {
      // Sin datos sensibles: solo el tipo de error.
      console.error("[redis]", error.message);
    });
    globalForRedis.redis = redis;
  }
  return globalForRedis.redis;
}

/** Espera a que la conexión esté lista (como máximo `timeoutMs`). Devuelve false si no conecta a tiempo. */
export async function waitForRedis(timeoutMs = 1_000): Promise<boolean> {
  const redis = getRedis();
  if (redis.status === "ready") return true;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      redis.off("ready", onReady);
      resolve(false);
    }, timeoutMs);
    function onReady() {
      clearTimeout(timer);
      resolve(true);
    }
    redis.once("ready", onReady);
  });
}
