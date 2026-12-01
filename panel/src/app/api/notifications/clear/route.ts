import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/auth/api";
import { clearNotifications } from "@/lib/repositories/notifications";

/** "Borrar notificaciones": solo para quien lo toca (los demás usuarios siguen viendo las suyas). */
export const POST = apiHandler({ permission: "notifications:read" }, async (_request, { session }) => {
  await clearNotifications(session!.user.id);
  return NextResponse.json({ ok: true });
});
