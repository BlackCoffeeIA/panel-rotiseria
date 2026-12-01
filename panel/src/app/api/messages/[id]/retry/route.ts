import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/auth/api";
import { retryMessage } from "@/lib/services/chats";
import { parseRetryInput } from "@/lib/validation/chats";
import { parseRouteId } from "@/lib/validation/fields";

type Params = { id: string };

/** `{ confirmUncertain?: boolean }` — obligatorio en true para reenviar un mensaje con resultado incierto. */
export const POST = apiHandler<Params>({ permission: "chats:write" }, async (request, { session, params }) => {
  const input = parseRetryInput(await request.json().catch(() => ({})));
  await retryMessage(parseRouteId(params.id), input.confirmUncertain, session!.user.id);
  return NextResponse.json({ ok: true });
});
