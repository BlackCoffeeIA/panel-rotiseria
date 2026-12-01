import { describe, expect, it } from "vitest";
import { can, isRole, PERMISSIONS, ROLES, type Permission } from "@/lib/auth/permissions";

describe("matriz de permisos", () => {
  it("ADMIN tiene todos los permisos", () => {
    for (const permission of Object.keys(PERMISSIONS) as Permission[]) {
      expect(can("ADMIN", permission)).toBe(true);
    }
  });

  it("KITCHEN solo accede a cocina", () => {
    const allowed = (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can("KITCHEN", p));
    expect(allowed.sort()).toEqual(["kitchen:read", "kitchen:transition"]);
  });

  it("ATTENTION opera todo el panel salvo conectar WhatsApp, configurar la IA y gestionar usuarios", () => {
    const denied = (Object.keys(PERMISSIONS) as Permission[]).filter((p) => !can("ATTENTION", p));
    expect(denied.sort()).toEqual(["ai:configure", "users:manage", "whatsapp:connect"]);
  });

  it("isRole solo acepta los roles definidos", () => {
    for (const role of ROLES) expect(isRole(role)).toBe(true);
    expect(isRole("admin")).toBe(false);
    expect(isRole("SUPERUSER")).toBe(false);
    expect(isRole(undefined)).toBe(false);
  });
});
