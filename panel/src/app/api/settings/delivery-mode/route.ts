import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { saveDeliveryMode } from "@/lib/services/settings";
import { parseDeliveryModeInput } from "@/lib/validation/settings";

/** Interruptor general de zonas de delivery; apagado = envío sin cargo (con `version`; conflicto = 409). */
export const PUT = apiHandler({ permission: "settings:write" }, async (request, { session }) => {
  const version = await saveDeliveryMode(parseDeliveryModeInput(await readJson(request)), session!.user.id);
  return NextResponse.json({ version });
});
