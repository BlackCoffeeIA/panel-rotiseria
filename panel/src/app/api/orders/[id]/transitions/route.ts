import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { transitionOrder } from "@/lib/services/orders";
import { parseTransitionInput } from "@/lib/validation/orders";
import { parseRouteId } from "@/lib/validation/fields";

type Params = { id: string };

/**
 * `{ to, version, reason?, origin? }`. El permiso fino depende de la transición
 * (tabla en src/lib/orders/status.ts) y lo valida el servicio.
 */
export const POST = apiHandler<Params>({ permission: "kitchen:transition" }, async (request, { session, params }) => {
  const input = parseTransitionInput(await readJson(request));
  const result = await transitionOrder(parseRouteId(params.id), input, { id: session!.user.id, role: session!.user.role });
  return NextResponse.json(result);
});
