import { describe, expect, it } from "vitest";
import { can, type Role } from "@/lib/auth/permissions";
import { canCancel, checkTransition, nextStatus, ORDER_STATUSES, TRANSITIONS, type DeliveryType, type OrderStatus } from "@/lib/orders/status";

const as = (role: Role) => (permission: Parameters<typeof can>[1]) => can(role, permission);
const order = (status: OrderStatus, deliveryType: DeliveryType = "DELIVERY") => ({ status, deliveryType });

describe("máquina de estados del pedido", () => {
  it("permite el recorrido completo de un DELIVERY", () => {
    const path: OrderStatus[] = ["NEW", "CONFIRMED", "PREPARING", "READY", "OUT_FOR_DELIVERY", "DELIVERED"];
    for (let i = 0; i < path.length - 1; i++) {
      expect(checkTransition(order(path[i]!), path[i + 1]!, as("ADMIN")).ok).toBe(true);
    }
  });

  it("permite el recorrido completo de un PICKUP", () => {
    const path: OrderStatus[] = ["NEW", "CONFIRMED", "PREPARING", "READY", "PICKED_UP"];
    for (let i = 0; i < path.length - 1; i++) {
      expect(checkTransition(order(path[i]!, "PICKUP"), path[i + 1]!, as("ATTENTION")).ok).toBe(true);
    }
  });

  it("OUT_FOR_DELIVERY y DELIVERED solo para DELIVERY; PICKED_UP solo para PICKUP", () => {
    expect(checkTransition(order("READY", "PICKUP"), "OUT_FOR_DELIVERY", as("ADMIN"))).toEqual({ ok: false, reason: "INVALID_TRANSITION" });
    expect(checkTransition(order("READY", "DELIVERY"), "PICKED_UP", as("ADMIN"))).toEqual({ ok: false, reason: "INVALID_TRANSITION" });
    expect(checkTransition(order("OUT_FOR_DELIVERY", "DELIVERY"), "DELIVERED", as("KITCHEN")).ok).toBe(true);
  });

  it("no permite saltos ni retrocesos", () => {
    expect(checkTransition(order("NEW"), "READY", as("ADMIN"))).toEqual({ ok: false, reason: "INVALID_TRANSITION" });
    expect(checkTransition(order("CONFIRMED"), "READY", as("ADMIN"))).toEqual({ ok: false, reason: "INVALID_TRANSITION" });
    expect(checkTransition(order("READY"), "PREPARING", as("ADMIN"))).toEqual({ ok: false, reason: "INVALID_TRANSITION" });
    expect(checkTransition(order("PREPARING"), "NEW", as("ADMIN"))).toEqual({ ok: false, reason: "INVALID_TRANSITION" });
  });

  it("los estados terminales no admiten cambios", () => {
    for (const terminal of ["DELIVERED", "PICKED_UP", "CANCELLED"] as const) {
      for (const to of ORDER_STATUSES) {
        expect(checkTransition(order(terminal), to, as("ADMIN")).ok).toBe(false);
      }
    }
  });

  it("KITCHEN solo hace transiciones de cocina: no confirma ni cancela", () => {
    expect(checkTransition(order("NEW"), "CONFIRMED", as("KITCHEN"))).toEqual({ ok: false, reason: "FORBIDDEN" });
    expect(checkTransition(order("CONFIRMED"), "CANCELLED", as("KITCHEN"), "x")).toEqual({ ok: false, reason: "FORBIDDEN" });
    expect(checkTransition(order("PREPARING"), "CANCELLED", as("KITCHEN"), "x")).toEqual({ ok: false, reason: "FORBIDDEN" });
    expect(checkTransition(order("CONFIRMED"), "PREPARING", as("KITCHEN")).ok).toBe(true);
    expect(checkTransition(order("PREPARING"), "READY", as("KITCHEN")).ok).toBe(true);
  });

  it("ADMIN y ATTENTION cancelan en cualquier estado no terminal; KITCHEN nunca", () => {
    expect(checkTransition(order("CONFIRMED"), "CANCELLED", as("ATTENTION"), "Cliente desistió").ok).toBe(true);
    expect(checkTransition(order("PREPARING"), "CANCELLED", as("ATTENTION"), "Sin stock").ok).toBe(true);
    expect(checkTransition(order("READY"), "CANCELLED", as("KITCHEN"), "x")).toEqual({ ok: false, reason: "FORBIDDEN" });
    expect(checkTransition(order("READY"), "CANCELLED", as("ADMIN"), "Sin repartidor").ok).toBe(true);
  });

  it("cancelar exige motivo", () => {
    expect(checkTransition(order("NEW"), "CANCELLED", as("ADMIN"))).toEqual({ ok: false, reason: "REASON_REQUIRED" });
    expect(checkTransition(order("NEW"), "CANCELLED", as("ADMIN"), "   ")).toEqual({ ok: false, reason: "REASON_REQUIRED" });
  });

  it("nextStatus sigue el flujo según el tipo de entrega", () => {
    expect(nextStatus(order("NEW"))).toBe("CONFIRMED");
    expect(nextStatus(order("READY", "DELIVERY"))).toBe("OUT_FOR_DELIVERY");
    expect(nextStatus(order("READY", "PICKUP"))).toBe("PICKED_UP");
    expect(nextStatus(order("OUT_FOR_DELIVERY"))).toBe("DELIVERED");
    expect(nextStatus(order("DELIVERED"))).toBeNull();
    expect(nextStatus(order("CANCELLED"))).toBeNull();
  });

  it("canCancel respeta el permiso de cancelación tardía", () => {
    expect(canCancel(order("CONFIRMED"), as("ATTENTION"))).toBe(true);
    expect(canCancel(order("READY"), as("ATTENTION"))).toBe(true);
    expect(canCancel(order("READY"), as("KITCHEN"))).toBe(false);
    expect(canCancel(order("READY"), as("ADMIN"))).toBe(true);
    expect(canCancel(order("OUT_FOR_DELIVERY"), as("ADMIN"))).toBe(false);
  });

  it("la tabla no tiene transiciones duplicadas", () => {
    const keys = TRANSITIONS.map((t) => `${t.from}>${t.to}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
