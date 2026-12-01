import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { saveBusinessSettings } from "@/lib/services/settings";
import { parseBusinessSettingsInput } from "@/lib/validation/settings";

/** Datos del negocio + reglas de pedidos (PUT completo con `version`; conflicto = 409). */
export const PUT = apiHandler({ permission: "settings:write" }, async (request, { session }) => {
  const version = await saveBusinessSettings(parseBusinessSettingsInput(await readJson(request)), session!.user.id);
  return NextResponse.json({ version });
});
