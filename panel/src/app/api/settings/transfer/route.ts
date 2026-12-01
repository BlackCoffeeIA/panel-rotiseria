import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { saveTransferDetails } from "@/lib/services/settings";
import { parseTransferDetailsInput } from "@/lib/validation/settings";

/** Datos de la cuenta para transferir (con `version`; conflicto = 409). */
export const PUT = apiHandler({ permission: "settings:write" }, async (request, { session }) => {
  const version = await saveTransferDetails(parseTransferDetailsInput(await readJson(request)), session!.user.id);
  return NextResponse.json({ version });
});
