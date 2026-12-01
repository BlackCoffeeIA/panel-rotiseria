"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatCents } from "@/lib/format";
import { formatCompactCents, niceTicks } from "@/lib/reports";

// Gráficos SVG propios (sin bibliotecas). Una sola serie por gráfico, en el color de los reportes (contrastado con la
// superficie oscura): no hace falta leyenda, el título dice qué se grafica. Ejes en un solo eje Y (nunca dos escalas).
// Línea 2 px, columnas de hasta 24 px con punta redondeada de 4 px, grilla de 1 px recesiva, tooltip al pasar o con
// el teclado, y la misma información en una tabla ("Ver datos").

const SERIES = "var(--color-report)";
const GRID = "var(--color-border)";
const SURFACE = "var(--color-surface)";

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

function Tooltip({ x, width, children }: { x: number; width: number; children: React.ReactNode }) {
  // Se mantiene dentro del gráfico: a la izquierda del punto si no entra a la derecha.
  const left = Math.min(Math.max(x + 12, 0), Math.max(width - 168, 0));
  return (
    <div role="status" className="pointer-events-none absolute top-2 z-10 w-40 rounded-control border border-border bg-surface-2 px-3 py-2 text-xs shadow-lg" style={{ left }}>
      {children}
    </div>
  );
}

function DataTable({ head, rows }: { head: [string, string, string?]; rows: [string, string, string?][] }) {
  return (
    <details className="mt-2 text-sm">
      <summary className="inline-flex min-h-11 cursor-pointer items-center text-muted hover:text-fg">Ver datos</summary>
      <div className="max-h-64 overflow-auto rounded-control border border-border">
        <table className="w-full">
          <thead className="sticky top-0 bg-surface-2 text-left text-xs uppercase tracking-wide text-subtle">
            <tr>
              {head.filter(Boolean).map((h, i) => (
                <th key={h} className={`px-3 py-2 font-medium ${i > 0 ? "text-right" : ""}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row[0]} className="border-t border-border/60">
                {row.filter((cell) => cell !== undefined).map((cell, i) => (
                  <td key={i} className={`tabular px-3 py-1.5 ${i > 0 ? "text-right" : "text-muted"}`}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export interface SalesPoint {
  /** Etiqueta del eje ("21 h", "5/10"). */
  label: string;
  /** Etiqueta del tooltip y la tabla ("21:00 a 21:59", "5/10/26" u "oct 26"). */
  fullLabel: string;
  salesCents: number;
  orders: number;
}

/** Ventas por hora, día o mes: área + línea con cursor que se pega al punto más cercano. */
export function SalesChart({ points, bucketHead }: { points: SalesPoint[]; bucketHead: string }) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const height = 240;
  const margin = { top: 12, right: 16, bottom: 28, left: 72 };
  const innerW = Math.max(width - margin.left - margin.right, 1);
  const innerH = height - margin.top - margin.bottom;
  const ticks = niceTicks(Math.max(...points.map((p) => p.salesCents), 0));
  const maxY = ticks.at(-1)!;
  const x = (i: number) => margin.left + (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (cents: number) => margin.top + innerH - (cents / maxY) * innerH;
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.salesCents).toFixed(1)}`).join(" ");
  const area = `${line} L${x(points.length - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`;
  // Etiquetas del eje X: una cada ~56 px como mínimo; siempre la última, y ninguna pegada a ella.
  const every = Math.max(1, Math.ceil(points.length / Math.max(1, Math.floor(innerW / 56))));
  const showLabel = (i: number) => i === points.length - 1 || (i % every === 0 && points.length - 1 - i >= every);

  function onPointerMove(event: PointerEvent<SVGRectElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = points.length === 1 ? 0 : (event.clientX - box.left) / box.width;
    setActive(Math.min(points.length - 1, Math.max(0, Math.round(ratio * (points.length - 1)))));
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    setActive((current) => Math.min(points.length - 1, Math.max(0, (current ?? (step > 0 ? -1 : points.length)) + step)));
  }

  const current = active === null ? null : points[active]!;
  return (
    <div>
      <div
        ref={ref}
        className="relative h-60 rounded-control focus-visible:outline-2 focus-visible:outline-brand"
        tabIndex={0}
        aria-label="Gráfico de ventas. Usá las flechas izquierda y derecha para recorrer los valores."
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
      >
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-hidden="true" className="block overflow-visible">
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={margin.left} x2={width - margin.right} y1={y(tick)} y2={y(tick)} stroke={GRID} strokeWidth={1} />
                <text x={margin.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="tabular fill-subtle text-[11px]">
                  {formatCompactCents(tick)}
                </text>
              </g>
            ))}
            {points.map((p, i) =>
              showLabel(i) ? (
                <text key={p.fullLabel} x={x(i)} y={height - 8} textAnchor={points.length === 1 ? "middle" : i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} className="tabular fill-subtle text-[11px]">
                  {p.label}
                </text>
              ) : null,
            )}
            {points.length > 1 && (
              <>
                <path d={area} fill={SERIES} fillOpacity={0.1} />
                <path d={line} fill="none" stroke={SERIES} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              </>
            )}
            {current && active !== null && <line x1={x(active)} x2={x(active)} y1={margin.top} y2={y(0)} stroke="var(--color-muted)" strokeWidth={1} />}
            {(points.length === 1 || current) && (
              <circle cx={x(active ?? 0)} cy={y((current ?? points[0]!).salesCents)} r={5} fill={SERIES} stroke={SURFACE} strokeWidth={2} />
            )}
            <rect
              x={margin.left}
              y={margin.top}
              width={innerW}
              height={innerH}
              fill="transparent"
              onPointerMove={onPointerMove}
              onPointerLeave={() => setActive(null)}
            />
          </svg>
        )}
        {current && active !== null && (
          <Tooltip x={x(active)} width={width}>
            <strong className="tabular block text-sm text-fg">{formatCents(current.salesCents)}</strong>
            <span className="text-muted">
              {current.fullLabel} · {current.orders} {current.orders === 1 ? "pedido" : "pedidos"}
            </span>
          </Tooltip>
        )}
      </div>
      <DataTable head={[bucketHead, "Ventas", "Pedidos"]} rows={points.map((p) => [p.fullLabel, formatCents(p.salesCents), String(p.orders)])} />
    </div>
  );
}

/** Pedidos por hora: columnas con tooltip por columna (la columna entera es el área sensible). */
export function HourlyChart({ hours }: { hours: { hour: number; orders: number }[] }) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const height = 220;
  const margin = { top: 20, right: 8, bottom: 28, left: 32 };
  const innerW = Math.max(width - margin.left - margin.right, 1);
  const innerH = height - margin.top - margin.bottom;
  const ticks = niceTicks(Math.max(...hours.map((h) => h.orders), 0), { integer: true });
  const maxY = ticks.at(-1)!;
  const band = innerW / hours.length;
  const barW = Math.min(24, Math.max(band - 2, 2));
  const y = (n: number) => margin.top + innerH - (n / maxY) * innerH;
  const peak = hours.reduce((best, h, i) => (h.orders > hours[best]!.orders ? i : best), 0);
  // Una etiqueta cada ~32 px como mínimo para que no se pisen.
  const labelEvery = Math.max(1, Math.ceil(32 / band));

  /** Columna con punta redondeada de 4 px y base recta. */
  function columnPath(cx: number, value: number) {
    const top = y(value);
    const bottom = y(0);
    const r = Math.min(4, (bottom - top) / 2, barW / 2);
    const left = cx - barW / 2;
    const right = cx + barW / 2;
    return `M${left},${bottom} L${left},${top + r} Q${left},${top} ${left + r},${top} L${right - r},${top} Q${right},${top} ${right},${top + r} L${right},${bottom} Z`;
  }

  return (
    <div>
      <div ref={ref} className="relative h-[220px]">
        {width > 0 && (
          <svg width={width} height={height} className="block overflow-visible" aria-label="Pedidos por hora" role="group">
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={margin.left} x2={width - margin.right} y1={y(tick)} y2={y(tick)} stroke={GRID} strokeWidth={1} />
                <text x={margin.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="tabular fill-subtle text-[11px]">
                  {tick}
                </text>
              </g>
            ))}
            {hours.map((h, i) => {
              const cx = margin.left + band * i + band / 2;
              return (
                <g
                  key={h.hour}
                  tabIndex={0}
                  role="img"
                  aria-label={`${h.hour} h: ${h.orders} ${h.orders === 1 ? "pedido" : "pedidos"}`}
                  onPointerEnter={() => setActive(i)}
                  onPointerLeave={() => setActive(null)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  className="outline-none"
                >
                  <rect x={margin.left + band * i} y={margin.top} width={band} height={innerH} fill="transparent" />
                  {h.orders > 0 && <path d={columnPath(cx, h.orders)} fill={SERIES} fillOpacity={active === null || active === i ? 1 : 0.55} />}
                  {i === peak && h.orders > 0 && (
                    <text x={cx} y={y(h.orders) - 6} textAnchor="middle" className="tabular fill-fg text-[11px] font-semibold">
                      {h.orders}
                    </text>
                  )}
                  {i % labelEvery === 0 && (
                    <text x={cx} y={height - 8} textAnchor="middle" className="tabular fill-subtle text-[11px]">
                      {h.hour}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}
        {active !== null && width > 0 && (
          <Tooltip x={margin.left + band * active + band / 2} width={width}>
            <strong className="tabular block text-sm text-fg">
              {hours[active]!.orders} {hours[active]!.orders === 1 ? "pedido" : "pedidos"}
            </strong>
            <span className="text-muted">
              de {hours[active]!.hour}:00 a {hours[active]!.hour}:59
            </span>
          </Tooltip>
        )}
      </div>
      <DataTable head={["Hora", "Pedidos"]} rows={hours.map((h) => [`${h.hour}:00 a ${h.hour}:59`, String(h.orders)])} />
    </div>
  );
}
