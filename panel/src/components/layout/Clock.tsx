"use client";

import { useEffect, useState } from "react";

const TIMEZONE = "America/Argentina/Buenos_Aires";
const dateFormat = new Intl.DateTimeFormat("es-AR", { weekday: "short", day: "numeric", month: "short", timeZone: TIMEZONE });
const timeFormat = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TIMEZONE });

/** Fecha y hora del negocio (Argentina), como en los encabezados de Pedidos y Cocina. */
export function Clock() {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const id = setInterval(tick, 15_000);
    return () => clearInterval(id);
  }, []);

  // Sin hora en el render del servidor para evitar diferencias de hidratación.
  if (!now) return <div className="h-12 w-24" aria-hidden="true" />;

  const date = dateFormat.format(now).replace(/\./g, "");
  return (
    <div className="text-right leading-tight" aria-label={`Hora actual ${timeFormat.format(now)}`}>
      <div className="text-sm capitalize text-muted">{date}</div>
      <div className="tabular text-2xl font-bold">{timeFormat.format(now)}</div>
    </div>
  );
}
