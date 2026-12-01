import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { saveBusinessHours } from "@/lib/services/settings";
import { parseHoursInput } from "@/lib/validation/settings";

/** Todos los turnos de la semana (`{ hours, version }`; conflicto = 409). */
export const PUT = apiHandler({ permission: "settings:write" }, async (request, { session }) => {
  const version = await saveBusinessHours(parseHoursInput(await readJson(request)), session!.user.id);
  return NextResponse.json({ version });
});
