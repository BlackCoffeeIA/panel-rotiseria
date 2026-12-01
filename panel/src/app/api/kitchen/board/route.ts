import { apiHandler } from "@/lib/auth/api";
import { can } from "@/lib/auth/permissions";
import { getPool } from "@/lib/db/pool";
import { jsonWithEtag } from "@/lib/http";
import { getOrderRules, kitchenBoard } from "@/lib/repositories/orders";

/**
 * Tablero de cocina para polling (~2 s): snapshot completo con ETag (304 si no cambió nada).
 * KITCHEN recibe una proyección reducida armada en el servidor.
 */
export const GET = apiHandler({ permission: "kitchen:read" }, async (request, { session }) => {
  const full = can(session!.user.role, "orders:read");
  const [items, rules] = await Promise.all([kitchenBoard({ full }), getOrderRules(getPool())]);
  return jsonWithEtag(request, { items, prepTimeMinutes: rules.prepTimeMinutes });
});
