"use client";

import { useEffect, useRef, useState } from "react";

export type HealthState = "checking" | "online" | "degraded" | "offline";

const INTERVAL_MS = 15_000;
const RETRY_MS = 5_000;

/**
 * Consulta /api/health periódicamente para mostrar el estado real del sistema
 * y el aviso de sin conexión / reconexión. Se pausa con la pestaña oculta.
 */
export function useHealth() {
  const [state, setState] = useState<HealthState>("checking");
  const [version, setVersion] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function check() {
      if (timer.current) clearTimeout(timer.current);
      let next: HealthState = "offline";
      try {
        const response = await fetch("/api/health", { cache: "no-store" });
        const body = (await response.json()) as { status?: string; version?: string };
        next = body.status === "ok" ? "online" : body.status === "degraded" ? "degraded" : "offline";
        if (!cancelled && body.version) setVersion(body.version);
      } catch {
        next = "offline";
      }
      if (cancelled) return;
      setState(next);
      if (document.visibilityState === "visible") {
        timer.current = setTimeout(check, next === "offline" ? RETRY_MS : INTERVAL_MS);
      }
    }

    function onVisibility() {
      if (document.visibilityState === "visible") void check();
      else if (timer.current) clearTimeout(timer.current);
    }

    void check();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", check);
    return () => {
      cancelled = true;
      if (timer.current) clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", check);
    };
  }, []);

  return { state, version };
}
