import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/auth/api";
import { markConversationRead } from "@/lib/repositories/chats";
import { parseRouteId } from "@/lib/validation/fields";

type Params = { id: string };

export const POST = apiHandler<Params>({ permission: "chats:write" }, async (_request, { params }) => {
  await markConversationRead(parseRouteId(params.id));
  return NextResponse.json({ ok: true });
});
