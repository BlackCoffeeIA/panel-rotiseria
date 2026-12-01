import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { jsonWithEtag } from "@/lib/http";
import { getConversation, updateConversation } from "@/lib/services/chats";
import { parseConversationPatch } from "@/lib/validation/chats";
import { parseRouteId } from "@/lib/validation/fields";

type Params = { id: string };

/** Conversación con los últimos 200 mensajes (polling con ETag). */
export const GET = apiHandler<Params>({ permission: "chats:read" }, async (request, { params }) => {
  return jsonWithEtag(request, await getConversation(parseRouteId(params.id)));
});

/** `{ customerId?: number | null, orderId?: number | null, mode?: "AI" | "HUMAN", needsHuman?: false }`. */
export const PATCH = apiHandler<Params>({ permission: "chats:write" }, async (request, { session, params }) => {
  const version = await updateConversation(parseRouteId(params.id), parseConversationPatch(await readJson(request)), session!.user.id);
  return NextResponse.json({ version });
});
