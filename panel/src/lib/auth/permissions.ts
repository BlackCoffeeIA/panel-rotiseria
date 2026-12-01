// Matriz de permisos. Módulo puro: se usa en servidor y en tests.
// Ocultar opciones en la UI no reemplaza este control: cada endpoint y página lo verifica.

export const ROLES = ["ADMIN", "ATTENTION", "KITCHEN"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: "Administrador",
  ATTENTION: "Atención",
  KITCHEN: "Cocina",
};

const ALL: readonly Role[] = ROLES;
const ADMIN_ATTENTION: readonly Role[] = ["ADMIN", "ATTENTION"];
const ADMIN_ONLY: readonly Role[] = ["ADMIN"];

// ATTENTION opera todo el panel (en un local chico la misma gente atiende y cocina).
// Solo ADMIN conecta WhatsApp y gestiona usuarios. KITCHEN queda definido (sin uso) para separar la cocina más adelante.
export const PERMISSIONS = {
  "orders:read": ADMIN_ATTENTION,
  "orders:write": ADMIN_ATTENTION,
  "orders:cancel-late": ADMIN_ATTENTION,
  "payments:write": ADMIN_ATTENTION,
  "kitchen:read": ALL,
  "kitchen:transition": ALL,
  "chats:read": ADMIN_ATTENTION,
  "chats:write": ADMIN_ATTENTION,
  "whatsapp:status": ADMIN_ATTENTION,
  "whatsapp:connect": ADMIN_ONLY,
  // Interruptor general y límite de gasto de la IA. Activar la IA por chat es `chats:write`.
  "ai:configure": ADMIN_ONLY,
  "products:read": ADMIN_ATTENTION,
  "products:write": ADMIN_ATTENTION,
  "customers:read": ADMIN_ATTENTION,
  "customers:write": ADMIN_ATTENTION,
  "history:read": ADMIN_ATTENTION,
  "reports:read": ADMIN_ATTENTION,
  "settings:read": ADMIN_ATTENTION,
  "settings:write": ADMIN_ATTENTION,
  // Campanita. Cada tipo de aviso además exige el permiso de lo que muestra (chats, pedidos, estado).
  "notifications:read": ADMIN_ATTENTION,
  "users:manage": ADMIN_ONLY,
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}
