import { describe, expect, it } from "vitest";
import {
  averageCents,
  formatCompactCents,
  bucketFullLabel,
  bucketLabel,
  fillSeries,
  granularity,
  hourlyWindow,
  niceTicks,
  parseReportRange,
  percentChange,
  previousRange,
  rangeDays,
  reportHref,
  reportQuickRange,
  share,
} from "@/lib/reports";

// 2026-10-13 02:30 UTC = 2026-10-12 23:30 en Buenos Aires.
const NOW = new Date("2026-10-13T02:30:00Z");

describe("rango de reportes", () => {
  it("por defecto son los últimos 30 días en hora de Buenos Aires", () => {
    expect(parseReportRange({}, NOW)).toEqual({ from: "2026-09-13", to: "2026-10-12" });
  });

  it("ignora fechas inválidas, invierte y recorta a un año", () => {
    expect(parseReportRange({ from: "2026-02-30", to: "x" }, NOW)).toEqual({ from: "2026-09-13", to: "2026-10-12" });
    expect(parseReportRange({ from: "2026-10-10", to: "2026-10-01" }, NOW)).toEqual({ from: "2026-10-01", to: "2026-10-10" });
    expect(parseReportRange({ from: "2020-01-01", to: "2026-10-12" }, NOW)).toEqual({ from: "2025-10-12", to: "2026-10-12" });
  });

  it("cuenta días con ambos extremos", () => {
    expect(rangeDays({ from: "2026-10-12", to: "2026-10-12" })).toBe(1);
    expect(rangeDays({ from: "2026-02-01", to: "2026-03-01" })).toBe(29);
  });

  it("el período anterior tiene el mismo largo y termina justo antes", () => {
    expect(previousRange({ from: "2026-10-12", to: "2026-10-12" })).toEqual({ from: "2026-10-11", to: "2026-10-11" });
    expect(previousRange({ from: "2026-09-13", to: "2026-10-12" })).toEqual({ from: "2026-08-14", to: "2026-09-12" });
  });

  it("arma los atajos", () => {
    expect(reportQuickRange("today", NOW)).toEqual({ from: "2026-10-12", to: "2026-10-12" });
    expect(reportQuickRange("7d", NOW)).toEqual({ from: "2026-10-06", to: "2026-10-12" });
    expect(reportQuickRange("thisMonth", NOW)).toEqual({ from: "2026-10-01", to: "2026-10-12" });
    expect(reportQuickRange("lastMonth", NOW)).toEqual({ from: "2026-09-01", to: "2026-09-30" });
    expect(reportQuickRange("lastMonth", new Date("2026-01-10T15:00:00Z"))).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(reportHref({ from: "2026-10-01", to: "2026-10-12" })).toBe("/reportes?from=2026-10-01&to=2026-10-12");
  });
});

describe("cálculos", () => {
  it("variación contra el período anterior; sin base no se inventa", () => {
    expect(percentChange(112, 100)).toBe(12);
    expect(percentChange(50, 100)).toBe(-50);
    expect(percentChange(5, 0)).toBeNull();
    expect(percentChange(0, 0)).toBeNull();
  });

  it("promedios y porcentajes enteros", () => {
    expect(averageCents(1_000_001, 3)).toBe(333_334);
    expect(averageCents(0, 0)).toBeNull();
    expect(share(1, 3)).toBe(33);
    expect(share(5, 0)).toBe(0);
  });

  it("serie diaria completa con ceros; mensual para rangos largos", () => {
    const range = { from: "2026-10-01", to: "2026-10-03" };
    expect(granularity(range)).toBe("day");
    expect(fillSeries(range, [{ bucket: "2026-10-02", salesCents: 500, orders: 1 }])).toEqual([
      { bucket: "2026-10-01", salesCents: 0, orders: 0 },
      { bucket: "2026-10-02", salesCents: 500, orders: 1 },
      { bucket: "2026-10-03", salesCents: 0, orders: 0 },
    ]);
    const long = { from: "2025-11-15", to: "2026-02-10" };
    expect(granularity(long)).toBe("month");
    expect(fillSeries(long, []).map((p) => p.bucket)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(bucketLabel("2026-10-05")).toBe("5/10");
    expect(bucketLabel("2026-01")).toBe("ene 26");
  });

  it("un solo día: serie por hora de 0 a 23 con ceros", () => {
    const day = { from: "2026-10-13", to: "2026-10-13" };
    expect(granularity(day)).toBe("hour");
    const filled = fillSeries(day, [{ bucket: "21", salesCents: 900, orders: 2 }]);
    expect(filled).toHaveLength(24);
    expect(filled[0]).toEqual({ bucket: "00", salesCents: 0, orders: 0 });
    expect(filled[21]).toEqual({ bucket: "21", salesCents: 900, orders: 2 });
    expect(bucketLabel("09")).toBe("9 h");
    expect(bucketFullLabel("21")).toBe("21:00 a 21:59");
    expect(bucketFullLabel("2026-10-05")).toBe("5/10/26");
    expect(bucketFullLabel("2026-01")).toBe("ene 26");
    expect(granularity({ from: "2026-10-12", to: "2026-10-13" })).toBe("day");
  });

  it("pedidos por hora: el día arranca a las 6 y se recortan las horas vacías de los extremos", () => {
    expect(hourlyWindow([])).toEqual([]);
    expect(
      hourlyWindow([
        { hour: 1, orders: 2 },
        { hour: 20, orders: 5 },
        { hour: 22, orders: 1 },
      ]),
    ).toEqual([
      { hour: 20, orders: 5 },
      { hour: 21, orders: 0 },
      { hour: 22, orders: 1 },
      { hour: 23, orders: 0 },
      { hour: 0, orders: 0 },
      { hour: 1, orders: 2 },
    ]);
  });

  it("marcas del eje redondas que cubren el máximo", () => {
    expect(niceTicks(0)).toEqual([0, 1]);
    expect(niceTicks(9_000_000)).toEqual([0, 2_500_000, 5_000_000, 7_500_000, 10_000_000]);
    expect(niceTicks(9, { integer: true })).toEqual([0, 5, 10]);
    expect(niceTicks(3, { integer: true })).toEqual([0, 1, 2, 3]);
  });

  it("abrevia importes para los ejes", () => {
    expect(formatCompactCents(0)).toBe("$ 0");
    expect(formatCompactCents(80_000)).toBe("$ 800");
    expect(formatCompactCents(30_000_000)).toBe("$ 300 mil");
    expect(formatCompactCents(25_000_000)).toBe("$ 250 mil");
    expect(formatCompactCents(125_000_000)).toBe("$ 1,3 M");
  });
});
