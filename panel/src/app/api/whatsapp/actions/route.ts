import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { requestConnectionAction } from "@/lib/services/chats";
import { parseWhatsAppAction } from "@/lib/validation/chats";

/** `{ action: "LOGOUT" | "RECONNECT" }`. Solo ADMIN. El bot la ejecuta en ~2 s (si está en línea). */
export const POST = apiHandler({ permission: "whatsapp:connect" }, async (request, { session }) => {
  const { action } = parseWhatsAppAction(await readJson(request));
  await requestConnectionAction(action, session!.user.id);
  return NextResponse.json({ ok: true }, { status: 202 });
});
