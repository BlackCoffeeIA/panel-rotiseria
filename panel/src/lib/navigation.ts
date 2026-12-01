import { can, type Permission, type Role } from "@/lib/auth/permissions";

export type NavIcon =
  | "orders"
  | "chats"
  | "kitchen"
  | "products"
  | "customers"
  | "history"
  | "reports"
  | "settings";

export interface NavItem {
  href: string;
  label: string;
  icon: NavIcon;
  permission: Permission;
}

/** Las 8 secciones del menú lateral. */
export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/pedidos", label: "Pedidos", icon: "orders", permission: "orders:read" },
  { href: "/chats", label: "Chats", icon: "chats", permission: "chats:read" },
  { href: "/cocina", label: "Cocina", icon: "kitchen", permission: "kitchen:read" },
  { href: "/productos", label: "Productos", icon: "products", permission: "products:read" },
  { href: "/clientes", label: "Clientes", icon: "customers", permission: "customers:read" },
  { href: "/historial", label: "Historial", icon: "history", permission: "history:read" },
  { href: "/reportes", label: "Reportes", icon: "reports", permission: "reports:read" },
  { href: "/configuracion", label: "Configuración", icon: "settings", permission: "settings:read" },
];

export function navItemsFor(role: Role): NavItem[] {
  return NAV_ITEMS.filter((item) => can(role, item.permission));
}

/** Pantalla para elegir una contraseña propia (obligatoria si la actual es provisoria). */
export const CHANGE_PASSWORD_PATH = "/cambiar-clave";

/** Pantalla inicial de cada rol: la primera sección permitida (KITCHEN → Cocina). */
export function homePathFor(role: Role): string {
  return navItemsFor(role)[0]?.href ?? "/login";
}

/**
 * Valida el destino posterior al login para evitar redirecciones abiertas:
 * solo rutas internas conocidas y permitidas para el rol.
 */
export function safeRedirectPath(candidate: string | null | undefined, role: Role): string {
  if (!candidate || !candidate.startsWith("/") || candidate.startsWith("//") || candidate.includes("\\")) {
    return homePathFor(role);
  }
  const allowed = navItemsFor(role).some(
    (item) => candidate === item.href || candidate.startsWith(`${item.href}/`) || candidate.startsWith(`${item.href}?`),
  );
  return allowed ? candidate : homePathFor(role);
}
