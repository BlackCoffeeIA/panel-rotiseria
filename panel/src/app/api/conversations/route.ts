import { apiHandler } from "@/lib/auth/api";
import { jsonWithEtag } from "@/lib/http";
import { listConversations } from "@/lib/repositories/chats";

export const GET = apiHandler({ permission: "chats:read" }, async (request) => {
  const params = request.nextUrl.searchParams;
  const items = await listConversations({ q: params.get("q")?.slice(0, 80) ?? null, unreadOnly: params.get("unread") === "1", needsHumanOnly: params.get("attention") === "1" }, 100);
  return jsonWithEtag(request, { items });
});
