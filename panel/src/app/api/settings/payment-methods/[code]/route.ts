import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { savePaymentMethod } from "@/lib/services/settings";
import { parsePaymentMethodInput } from "@/lib/validation/settings";

/** `{ isEnabled }`. Siempre queda al menos un medio de pago habilitado. */
export const PATCH = apiHandler<{ code: string }>({ permission: "settings:write" }, async (request, { session, params }) => {
  await savePaymentMethod(params.code, parsePaymentMethodInput(await readJson(request)).isEnabled, session!.user.id);
  return NextResponse.json({ ok: true });
});
