import { describe, expect, it } from "vitest";
import { homePathFor, NAV_ITEMS, navItemsFor, safeRedirectPath } from "@/lib/navigation";

describe("navegación por rol", () => {
  it("el menú tiene las 8 secciones en orden", () => {
    expect(NAV_ITEMS.map((i) => i.label)).toEqual([
      "Pedidos", "Chats", "Cocina", "Productos", "Clientes", "Historial", "Reportes", "Configuración",
    ]);
  });

  it("ADMIN ve las 8 secciones", () => {
    expect(navItemsFor("ADMIN")).toHaveLength(8);
  });

  it("ATTENTION ve las 8 secciones (WhatsApp y usuarios se restringen dentro de cada pantalla)", () => {
    expect(navItemsFor("ATTENTION")).toHaveLength(8);
  });

  it("KITCHEN solo ve Cocina y es su pantalla inicial", () => {
    expect(navItemsFor("KITCHEN").map((i) => i.href)).toEqual(["/cocina"]);
    expect(homePathFor("KITCHEN")).toBe("/cocina");
    expect(homePathFor("ADMIN")).toBe("/pedidos");
  });
});

describe("safeRedirectPath (sin redirecciones abiertas)", () => {
  it("acepta rutas internas permitidas para el rol", () => {
    expect(safeRedirectPath("/chats", "ATTENTION")).toBe("/chats");
    expect(safeRedirectPath("/pedidos?estado=NEW", "ADMIN")).toBe("/pedidos?estado=NEW");
  });

  it("rechaza destinos externos o malformados", () => {
    for (const candidate of ["https://evil.com", "//evil.com", "/\\evil.com", "evil", "", null, undefined]) {
      expect(safeRedirectPath(candidate, "ADMIN")).toBe("/pedidos");
    }
  });

  it("rechaza secciones no permitidas para el rol", () => {
    expect(safeRedirectPath("/configuracion", "KITCHEN")).toBe("/cocina");
    expect(safeRedirectPath("/reportes", "KITCHEN")).toBe("/cocina");
    expect(safeRedirectPath("/reportes", "ATTENTION")).toBe("/reportes");
    expect(safeRedirectPath("/pedidos-falsos", "ADMIN")).toBe("/pedidos");
  });
});
