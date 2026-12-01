import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { Errors } from "@/lib/errors";
import { dismissNotification } from "@/lib/repositories/notifications";

/** ✕ de un aviso: lo borra solo para quien lo toca (los demás usuarios lo siguen viendo). */
export const POST = apiHandler({ permission: "notifications:read" }, async (request, { session }) => {
  const body = (await readJson(request)) as { key?: unknown } | null;
  const key = body?.key;
  if (typeof key !== "string" || key.length < 1 || key.length > 200) {
    throw Errors.validation({ key: "Falta el aviso a borrar." });
  }
  await dismissNotification(session!.user.id, key);
  return NextResponse.json({ ok: true });
});
