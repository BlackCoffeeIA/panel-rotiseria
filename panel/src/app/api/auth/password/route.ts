import { NextResponse } from "next/server";
import { apiHandler, clientIp, readJson } from "@/lib/auth/api";
import { changeOwnPassword } from "@/lib/services/auth";
import { parseChangePasswordInput } from "@/lib/validation/users";

/** Cambio de la propia contraseña. Disponible aun con contraseña provisoria (es la forma de salir de ella). */
export const POST = apiHandler({ allowPendingPasswordChange: true }, async (request, { session }) => {
  const input = parseChangePasswordInput(await readJson(request));
  await changeOwnPassword(session!, input, { ip: clientIp(request), userAgent: request.headers.get("user-agent") });
  return NextResponse.json({ ok: true });
});
