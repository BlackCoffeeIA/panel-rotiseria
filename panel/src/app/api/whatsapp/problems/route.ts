import { apiHandler } from "@/lib/auth/api";
import { jsonWithEtag } from "@/lib/http";
import { listSendProblems } from "@/lib/repositories/chats";

/** Envíos que necesitan decisión humana (sin más reintentos o inciertos). */
export const GET = apiHandler({ permission: "chats:read" }, async (request) => {
  return jsonWithEtag(request, { items: await listSendProblems(50) });
});
