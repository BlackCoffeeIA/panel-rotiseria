"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface PollingState<T> {
  data: T | null;
  /** true si la última consulta falló (sin conexión, servidor caído…). */
  offline: boolean;
  /** Mensaje del último error HTTP (p. ej. sesión vencida). */
  error: string | null;
  /** Diferencia reloj del servidor − reloj del dispositivo, en ms (para cronómetros). */
  clockOffsetMs: number;
  /** Fuerza una consulta inmediata (después de una acción o un 409). */
  refresh: () => Promise<void>;
}

/**
 * Polling controlado (~2 s) con ETag: si nada cambió el servidor responde 304 sin cuerpo.
 * Se pausa con la pestaña oculta y reintenta solo; nunca superpone dos consultas.
 */
export function usePolling<T>(url: string, intervalMs = 2000): PollingState<T> {
  const [data, setData] = useState<T | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const etag = useRef<string | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);
  const currentUrl = useRef(url);

  const poll = useCallback(async () => {
    if (inFlight.current) return inFlight.current;
    const requestUrl = url;
    const run = (async () => {
      try {
        const headers: HeadersInit = etag.current && currentUrl.current === requestUrl ? { "If-None-Match": etag.current } : {};
        const response = await fetch(requestUrl, { cache: "no-store", headers });
        const serverDate = response.headers.get("date");
        if (serverDate) setClockOffsetMs(new Date(serverDate).getTime() - Date.now());
        setOffline(false);
        if (response.status === 304) return;
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          setError(response.status === 401 ? "Tu sesión venció. Volvé a iniciar sesión." : (body?.error?.message ?? "No se pudo actualizar."));
          return;
        }
        etag.current = response.headers.get("etag");
        currentUrl.current = requestUrl;
        setError(null);
        setData((await response.json()) as T);
      } catch {
        setOffline(true);
      } finally {
        inFlight.current = null;
      }
    })();
    inFlight.current = run;
    return run;
  }, [url]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const loop = async () => {
      if (!document.hidden) await poll();
      if (!stopped) timer = setTimeout(loop, intervalMs);
    };
    void loop();
    const onVisible = () => !document.hidden && void poll();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [poll, intervalMs]);

  return { data, offline, error, clockOffsetMs, refresh: poll };
}

/** Re-render periódico para cronómetros (por defecto cada 15 s). */
export function useNow(clockOffsetMs: number, everyMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now + clockOffsetMs;
}

/** Minutos enteros transcurridos desde `iso` (nunca negativos). */
export function minutesSince(iso: string | null, now: number): number {
  if (!iso) return 0;
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
}
