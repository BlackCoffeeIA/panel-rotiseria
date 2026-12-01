import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { resetUserPassword } from "@/lib/services/users";
import { parseRouteId } from "@/lib/validation/fields";
import { parsePasswordInput } from "@/lib/validation/users";

/** Contraseña nueva elegida por un administrador. Cierra las sesiones abiertas de ese usuario. */
export const POST = apiHandler<{ id: string }>({ permission: "users:manage" }, async (request, { session, params }) => {
  const { password } = parsePasswordInput(await readJson(request));
  await resetUserPassword(parseRouteId(params.id), password, { userId: session!.user.id, sessionId: session!.sessionId });
  return NextResponse.json({ ok: true });
});
