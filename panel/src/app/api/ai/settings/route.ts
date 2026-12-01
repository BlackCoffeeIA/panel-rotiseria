import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { jsonWithEtag } from "@/lib/http";
import { getAiSettings } from "@/lib/repositories/ai";
import { saveAiSettings } from "@/lib/services/ai";
import { parseAiSettingsInput } from "@/lib/validation/ai";

/** Estado de la IA: interruptor, límite, gasto de hoy y lo que informó el bot (modelo, si está lista). */
export const GET = apiHandler({ permission: "whatsapp:status" }, async (request) => {
  return jsonWithEtag(request, await getAiSettings());
});

/** `{ enabled, dailyBudgetMicros }`. Solo ADMIN. */
export const PUT = apiHandler({ permission: "ai:configure" }, async (request, { session }) => {
  return NextResponse.json(await saveAiSettings(parseAiSettingsInput(await readJson(request)), session!.user.id));
});
