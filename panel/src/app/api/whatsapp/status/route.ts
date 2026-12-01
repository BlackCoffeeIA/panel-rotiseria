import { apiHandler } from "@/lib/auth/api";
import { jsonWithEtag } from "@/lib/http";
import { getWhatsAppStatus } from "@/lib/repositories/chats";

/** Estado de la conexión, señal de vida del bot y cola de envíos (sin el QR ni datos sensibles). */
export const GET = apiHandler({ permission: "whatsapp:status" }, async (request) => {
  return jsonWithEtag(request, await getWhatsAppStatus());
});
