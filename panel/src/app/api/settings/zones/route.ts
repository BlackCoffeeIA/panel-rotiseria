import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { createDeliveryZone } from "@/lib/services/settings";
import { parseDeliveryZoneInput } from "@/lib/validation/settings";

export const POST = apiHandler({ permission: "settings:write" }, async (request, { session }) => {
  const id = await createDeliveryZone(parseDeliveryZoneInput(await readJson(request)), session!.user.id);
  return NextResponse.json({ id }, { status: 201 });
});
