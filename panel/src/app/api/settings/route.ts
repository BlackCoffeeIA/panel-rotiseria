import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/auth/api";
import { getSettingsSnapshot } from "@/lib/services/settings";

/** Datos del negocio, horarios, medios de pago, zonas y avisos de WhatsApp (con sus versiones). */
export const GET = apiHandler({ permission: "settings:read" }, async () => {
  return NextResponse.json(await getSettingsSnapshot());
});
