import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { deleteUser, updateUser } from "@/lib/services/users";
import { parseRouteId } from "@/lib/validation/fields";
import { parseUpdateUserInput } from "@/lib/validation/users";

/** Nombre, rol y estado (PUT completo con `version`). */
export const PUT = apiHandler<{ id: string }>({ permission: "users:manage" }, async (request, { session, params }) => {
  const version = await updateUser(parseRouteId(params.id), parseUpdateUserInput(await readJson(request)), { userId: session!.user.id, sessionId: session!.sessionId });
  return NextResponse.json({ version });
});

/** Borra el usuario (baja lógica: la auditoría conserva su nombre). `?version=` opcional para detectar conflictos. */
export const DELETE = apiHandler<{ id: string }>({ permission: "users:manage" }, async (request, { session, params }) => {
  const version = Number(request.nextUrl.searchParams.get("version")) || null;
  await deleteUser(parseRouteId(params.id), version, { userId: session!.user.id, sessionId: session!.sessionId });
  return NextResponse.json({ ok: true });
});
