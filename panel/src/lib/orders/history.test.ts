import { describe, expect, it } from "vitest";
import { addDays, businessDay, isDay } from "@/lib/business-days";
import { historyHref, parseHistoryFilters, quickRange } from "@/lib/orders/history";

// 2026-10-13 02:30 UTC = 2026-10-12 23:30 en Buenos Aires (UTC-3).
const NOW = new Date("2026-10-13T02:30:00Z");

describe("días del negocio", () => {
  it("usa la fecha de Buenos Aires, no la UTC", () => {
    expect(businessDay(NOW)).toBe("2026-10-12");
    expect(businessDay(new Date("2026-10-13T03:00:00Z"))).toBe("2026-10-13");
  });

  it("suma días cruzando meses y años", () => {
    expect(addDays("2026-10-12", -6)).toBe("2026-10-06");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("valida fechas de calendario reales", () => {
    expect(isDay("2026-10-12")).toBe(true);
    expect(isDay("2026-02-30")).toBe(false);
    expect(isDay("2026-13-01")).toBe(false);
    expect(isDay("12/10/2026")).toBe(false);
    expect(isDay("1999-01-01")).toBe(false);
    expect(isDay(undefined)).toBe(false);
  });

  it("arma los rangos rápidos", () => {
    expect(quickRange("today", NOW)).toEqual({ from: "2026-10-12", to: "2026-10-12" });
    expect(quickRange("yesterday", NOW)).toEqual({ from: "2026-10-11", to: "2026-10-11" });
    expect(quickRange("7d", NOW)).toEqual({ from: "2026-10-06", to: "2026-10-12" });
    expect(quickRange("30d", NOW)).toEqual({ from: "2026-09-13", to: "2026-10-12" });
  });
});

describe("filtros del historial", () => {
  it("por defecto muestra pedidos de los últimos 7 días", () => {
    expect(parseHistoryFilters({}, NOW)).toEqual({
      view: "orders",
      from: "2026-10-06",
      to: "2026-10-12",
      status: null,
      deliveryType: null,
      change: null,
      actor: null,
      q: "",
      page: 1,
    });
  });

  it("acepta filtros válidos", () => {
    const filters = parseHistoryFilters(
      { view: "changes", from: "2026-10-01", to: "2026-10-05", status: "CANCELLED", deliveryType: "PICKUP", change: "CREATED", actor: "7", q: "  Ana  ", page: "3" },
      NOW,
    );
    expect(filters).toMatchObject({ view: "changes", from: "2026-10-01", to: "2026-10-05", status: "CANCELLED", deliveryType: "PICKUP", change: "CREATED", q: "Ana", page: 3 });
    expect(filters.actor).toEqual({ kind: "USER", userId: 7 });
    expect(parseHistoryFilters({ actor: "BOT" }, NOW).actor).toEqual({ kind: "BOT" });
    expect(parseHistoryFilters({ actor: "SYSTEM" }, NOW).actor).toEqual({ kind: "SYSTEM" });
  });

  it("ignora valores desconocidos o inválidos", () => {
    const filters = parseHistoryFilters({ view: "x", from: "ayer", to: "2026-02-30", status: "NEW", deliveryType: "MOTO", change: "X", actor: "-1", page: "-4" }, NOW);
    expect(filters).toMatchObject({ view: "orders", from: "2026-10-06", to: "2026-10-12", status: null, deliveryType: null, change: null, actor: null, page: 1 });
    expect(parseHistoryFilters({ actor: "1 OR 1=1" }, NOW).actor).toBeNull();
    expect(parseHistoryFilters({ q: "x".repeat(200) }, NOW).q).toHaveLength(80);
  });

  it("invierte el rango si desde es posterior a hasta", () => {
    expect(parseHistoryFilters({ from: "2026-10-10", to: "2026-10-01" }, NOW)).toMatchObject({ from: "2026-10-01", to: "2026-10-10" });
  });

  it("arma la URL con los filtros de cada vista y la vuelve a leer igual", () => {
    const orders = parseHistoryFilters({ from: "2026-10-01", to: "2026-10-05", status: "FINISHED", deliveryType: "DELIVERY", q: "Ana", page: "2", actor: "BOT" }, NOW);
    expect(historyHref(orders)).toBe("/historial?from=2026-10-01&to=2026-10-05&status=FINISHED&deliveryType=DELIVERY&q=Ana&page=2");
    const changes = parseHistoryFilters({ view: "changes", from: "2026-10-01", to: "2026-10-05", change: "CANCELLED", actor: "BOT", status: "FINISHED" }, NOW);
    const href = historyHref(changes);
    expect(href).toBe("/historial?view=changes&from=2026-10-01&to=2026-10-05&change=CANCELLED&actor=BOT");
    expect(parseHistoryFilters(Object.fromEntries(new URL(href, "http://x").searchParams), NOW)).toEqual({ ...changes, status: null });
  });
});
