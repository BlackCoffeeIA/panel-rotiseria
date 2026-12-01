import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/auth/api";
import { discardMessage } from "@/lib/services/chats";
import { parseRouteId } from "@/lib/validation/fields";

type Params = { id: string };

export const POST = apiHandler<Params>({ permission: "chats:write" }, async (_request, { session, params }) => {
  await discardMessage(parseRouteId(params.id), session!.user.id);
  return NextResponse.json({ ok: true });
});
