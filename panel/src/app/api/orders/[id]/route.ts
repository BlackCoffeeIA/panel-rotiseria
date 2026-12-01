import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { getOrder, updateOrder } from "@/lib/services/orders";
import { parseUpdateOrderInput } from "@/lib/validation/orders";
import { parseRouteId } from "@/lib/validation/fields";

type Params = { id: string };

export const GET = apiHandler<Params>({ permission: "orders:read" }, async (_request, { params }) => {
  return NextResponse.json(await getOrder(parseRouteId(params.id)));
});

/** Edición controlada (solo NEW/CONFIRMED, sin cobros). Reemplaza ítems y datos de entrega; requiere `version`. */
export const PATCH = apiHandler<Params>({ permission: "orders:write" }, async (request, { session, params }) => {
  const { version, ...input } = parseUpdateOrderInput(await readJson(request));
  const newVersion = await updateOrder(parseRouteId(params.id), input, version, { id: session!.user.id, role: session!.user.role });
  return NextResponse.json({ version: newVersion });
});
