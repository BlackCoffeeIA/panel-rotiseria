import { describe, expect, it } from "vitest";
import { aiBudgetPercent, buildNotifications, newestAt, timeAgo, unseenCount, type NotificationSources } from "@/lib/notifications";

const contact = { id: 7, customerName: null, profileName: "Ana", phoneE164: null };
const empty: NotificationSources = { needsHuman: null, newOrders: null, transfers: null, sendProblems: null, ai: null };
const ai = (costMicros: number, enabled = true, dailyBudgetMicros = 1_000_000) => ({ enabled, dailyBudgetMicros, costMicros, lastRunAt: "2026-10-13T15:00:00.000Z", day: "2026-10-13" });

describe("buildNotifications", () => {
  it("sin fuentes (rol sin permisos) o sin pendientes: lista vacía", () => {
    expect(buildNotifications(empty)).toEqual({ items: [], total: 0 });
    expect(buildNotifications({ ...empty, needsHuman: { items: [], total: 0 }, ai: ai(0) })).toEqual({ items: [], total: 0 });
  });

  it("transferencia sin cobrar: aviso para verificar el pago, con enlace al pedido", () => {
    const { items, total } = buildNotifications({
      ...empty,
      transfers: { items: [{ id: 51, number: 1004, customerName: "Ana Gomez", totalCents: 2_800_000, at: "2026-10-13T14:00:00.000Z" }], total: 2 },
    });
    expect(total).toBe(2);
    expect(items[0]).toMatchObject({ key: "transfer-51", kind: "TRANSFER_PENDING", tone: "warning", title: "Pago por transferencia #1004", href: "/pedidos?pedido=51" });
    expect(items[0]!.detail).toContain("verificá que llegue la transferencia");
  });

  it("arma cada tipo con su enlace y ordena del más reciente al más viejo", () => {
    const { items, total } = buildNotifications({
      needsHuman: { items: [{ ...contact, reason: "Pidió hablar con una persona", at: "2026-10-13T12:00:00.000Z" }], total: 3 },
      newOrders: { items: [{ id: 50, number: 1003, customerName: "Juan", totalCents: 1_250_000, at: "2026-10-13T14:00:00.000Z" }], total: 1 },
      transfers: null,
      sendProblems: {
        items: [{ messageId: 9, conversationId: 7, status: "DEAD", kind: "NOTIFICATION", orderNumber: 1001, contact, at: "2026-10-13T13:00:00.000Z" }],
        total: 1,
      },
      ai: null,
    });
    // El total usa los totales reales de cada fuente (no solo los listados).
    expect(total).toBe(5);
    expect(items.map((i) => [i.kind, i.href])).toEqual([
      ["NEW_ORDER", "/pedidos?pedido=50"],
      ["SEND_PROBLEM", "/chats?c=7"],
      ["NEEDS_HUMAN", "/chats?c=7"],
    ]);
    expect(items[0]!.title).toBe("Pedido nuevo por WhatsApp #1003");
    expect(items[0]!.detail).toContain("Juan");
    expect(items[1]!.detail).toBe("Aviso del pedido #1001 a Ana · reintentalo o descartalo");
    expect(items[2]!.detail).toBe("Ana · Pidió hablar con una persona");
  });

  it("un chat derivado de nuevo genera un aviso nuevo (la clave incluye la hora)", () => {
    const at = (iso: string) => buildNotifications({ ...empty, needsHuman: { items: [{ ...contact, reason: null, at: iso }], total: 1 } }).items[0]!.key;
    expect(at("2026-10-13T12:00:00.000Z")).not.toBe(at("2026-10-13T18:00:00.000Z"));
  });

  it("envío incierto: pide revisar antes de reenviar", () => {
    const { items } = buildNotifications({
      ...empty,
      sendProblems: { items: [{ messageId: 1, conversationId: 7, status: "UNCERTAIN", kind: "MANUAL", orderNumber: null, contact, at: "2026-10-13T13:00:00.000Z" }], total: 1 },
    });
    expect(items[0]).toMatchObject({ tone: "warning", title: "Un mensaje quedó sin confirmar", detail: "Mensaje a Ana · revisá si llegó antes de reenviar" });
  });

  it("gasto de IA: avisa desde el 80 %, en rojo al llegar al límite, nada si está apagada o sin límite", () => {
    expect(buildNotifications({ ...empty, ai: ai(790_000) }).items).toEqual([]);
    expect(buildNotifications({ ...empty, ai: ai(850_000) }).items[0]).toMatchObject({ tone: "warning", title: "La IA ya usó el 85 % del límite de hoy", href: "/configuracion#ia", key: "ai-2026-10-13-warn" });
    expect(buildNotifications({ ...empty, ai: ai(1_200_000) }).items[0]).toMatchObject({ tone: "danger", key: "ai-2026-10-13-limit" });
    expect(buildNotifications({ ...empty, ai: ai(2_000_000, false) }).total).toBe(0);
    expect(buildNotifications({ ...empty, ai: ai(2_000_000, true, 0) }).total).toBe(0);
  });
});

describe("helpers", () => {
  it("aiBudgetPercent", () => {
    expect(aiBudgetPercent(799_999, 1_000_000)).toBe(79);
    expect(aiBudgetPercent(1, 0)).toBeNull();
  });

  it("unseenCount y newestAt: lo posterior a la última marca es nuevo", () => {
    const items = buildNotifications({
      ...empty,
      newOrders: {
        items: [
          { id: 1, number: 1, customerName: "A", totalCents: 1, at: "2026-10-13T10:00:00.000Z" },
          { id: 2, number: 2, customerName: "B", totalCents: 1, at: "2026-10-13T11:00:00.000Z" },
        ],
        total: 2,
      },
    }).items;
    expect(unseenCount(items, null)).toBe(2);
    expect(unseenCount(items, "2026-10-13T10:00:00.000Z")).toBe(1);
    expect(unseenCount(items, newestAt(items))).toBe(0);
    expect(newestAt([])).toBeNull();
    // Los resueltos nunca cuentan como nuevos.
    expect(unseenCount(items.map((i) => ({ ...i, resolved: true })), null)).toBe(0);
  });

  it("timeAgo", () => {
    const now = new Date("2026-10-13T15:00:00.000Z").getTime();
    expect(timeAgo("2026-10-13T14:59:40.000Z", now)).toBe("recién");
    expect(timeAgo("2026-10-13T14:55:00.000Z", now)).toBe("hace 5 min");
    expect(timeAgo("2026-10-13T12:00:00.000Z", now)).toBe("hace 3 h");
    expect(timeAgo("2026-10-12T12:00:00.000Z", now)).toBe("hace 1 día");
    expect(timeAgo("2026-10-10T12:00:00.000Z", now)).toBe("hace 3 días");
  });
});
