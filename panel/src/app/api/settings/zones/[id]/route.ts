import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { saveDeliveryZone } from "@/lib/services/settings";
import { parseRouteId } from "@/lib/validation/fields";
import { parseDeliveryZoneInput } from "@/lib/validation/settings";

/** Edición completa con `version`. Las zonas no se borran: se desactivan (los pedidos guardan la zona usada). */
export const PUT = apiHandler<{ id: string }>({ permission: "settings:write" }, async (request, { session, params }) => {
  const version = await saveDeliveryZone(parseRouteId(params.id), parseDeliveryZoneInput(await readJson(request)), session!.user.id);
  return NextResponse.json({ version });
});
