import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { createUser, getUsers } from "@/lib/services/users";
import { parseCreateUserInput } from "@/lib/validation/users";

/** Usuarios del panel. Solo ADMIN (`users:manage`). Nunca devuelve contraseñas ni hashes. */
export const GET = apiHandler({ permission: "users:manage" }, async () => {
  return NextResponse.json({ items: await getUsers() });
});

export const POST = apiHandler({ permission: "users:manage" }, async (request, { session }) => {
  const id = await createUser(parseCreateUserInput(await readJson(request)), { userId: session!.user.id, sessionId: session!.sessionId });
  return NextResponse.json({ id }, { status: 201 });
});
