import "server-only";
import { getRedis } from "@/lib/redis/client";
import { countRecentFailures } from "@/lib/repositories/login-attempts";

// Límite de intentos fallidos de login en una ventana de 15 minutos.
export const LOGIN_WINDOW_SECONDS = 15 * 60;
export const MAX_FAILURES_PER_USER = 5;
export const MAX_FAILURES_PER_IP = 20;

const userKey = (username: string) => `rl:login:user:${username}`;
const ipKey = (ip: string) => `rl:login:ip:${ip}`;

export interface RateLimitStatus {
  limited: boolean;
  retryAfterSeconds: number;
  source: "redis" | "postgres";
}

/** ¿Está bloqueado este usuario/IP? Usa Redis y, si no responde, cuenta en PostgreSQL. */
export async function checkLoginRateLimit(username: string, ip: string): Promise<RateLimitStatus> {
  try {
    const redis = getRedis();
    const results = await redis
      .multi()
      .get(userKey(username))
      .get(ipKey(ip))
      .ttl(userKey(username))
      .ttl(ipKey(ip))
      .exec();
    if (!results) throw new Error("transacción Redis abortada");
    const [userCount, ipCount, userTtl, ipTtl] = results.map(([error, value]) => {
      if (error) throw error;
      return value as string | number | null;
    });
    const userLimited = Number(userCount ?? 0) >= MAX_FAILURES_PER_USER;
    const ipLimited = Number(ipCount ?? 0) >= MAX_FAILURES_PER_IP;
    const ttl = Math.max(userLimited ? Number(userTtl) : 0, ipLimited ? Number(ipTtl) : 0);
    return {
      limited: userLimited || ipLimited,
      retryAfterSeconds: ttl > 0 ? ttl : LOGIN_WINDOW_SECONDS,
      source: "redis",
    };
  } catch {
    const { byUser, byIp } = await countRecentFailures({ username, ip, windowSeconds: LOGIN_WINDOW_SECONDS });
    return {
      limited: byUser >= MAX_FAILURES_PER_USER || byIp >= MAX_FAILURES_PER_IP,
      retryAfterSeconds: LOGIN_WINDOW_SECONDS,
      source: "postgres",
    };
  }
}

/** Suma un fallo. Si Redis no responde, el respaldo es el registro en login_attempts. */
export async function registerLoginFailure(username: string, ip: string): Promise<void> {
  try {
    await getRedis()
      .multi()
      .incr(userKey(username))
      .expire(userKey(username), LOGIN_WINDOW_SECONDS, "NX")
      .incr(ipKey(ip))
      .expire(ipKey(ip), LOGIN_WINDOW_SECONDS, "NX")
      .exec();
  } catch {
    // Sin Redis: checkLoginRateLimit contará desde PostgreSQL.
  }
}

export async function clearUserFailures(username: string): Promise<void> {
  try {
    await getRedis().del(userKey(username));
  } catch {
    // No crítico.
  }
}
