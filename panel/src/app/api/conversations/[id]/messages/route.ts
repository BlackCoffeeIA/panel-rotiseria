import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { sendPanelMessage } from "@/lib/services/chats";
import { parseIdempotencyKey, parseSendMessageInput } from "@/lib/validation/chats";
import { parseRouteId } from "@/lib/validation/fields";

type Params = { id: string };

/** Encola un mensaje (PENDING). Requiere header `Idempotency-Key`. 201 nuevo, 200 si ya existía con esa clave. */
export const POST = apiHandler<Params>({ permission: "chats:write" }, async (request, { session, params }) => {
  const key = parseIdempotencyKey(request.headers.get("idempotency-key"));
  const { body } = parseSendMessageInput(await readJson(request));
  const result = await sendPanelMessage(parseRouteId(params.id), body, key, session!.user.id);
  return NextResponse.json(result, { status: result.duplicate ? 200 : 201 });
});
