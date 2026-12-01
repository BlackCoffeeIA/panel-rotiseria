import { withTransaction } from "../db.js";
import { insertMessage, linkCustomerByPhone, touchConversation, upsertConversation } from "../repositories/messaging.js";
import { jidToPhone } from "../whatsapp/jid.js";
import type { IncomingMessage } from "../whatsapp/provider.js";

/**
 * Guarda un mensaje de WhatsApp. Un mensaje repetido (mismo ID) no se duplica.
 * - Entrante: suma no leídos y vincula al cliente si el número coincide.
 * - Propio escrito desde el teléfono vinculado: se guarda como saliente (PHONE). El eco de los que envía el bot
 *   ya existe con el mismo ID (se genera antes de enviar), así que no se duplica.
 * - Contacto con número oculto (@lid): sin número, no se vincula a otro.
 */
export async function storeIncoming(message: IncomingMessage): Promise<{ conversationId: number; messageId: number; direction: "IN" | "OUT" } | null> {
  const phoneE164 = jidToPhone(message.chatJid) ?? jidToPhone(message.phoneJid);
  return withTransaction(async (client) => {
    const conversation = await upsertConversation({ jid: message.chatJid, phoneE164, profileName: message.profileName }, client);
    if (conversation.customerId === null && conversation.phoneE164) await linkCustomerByPhone(conversation.id, conversation.phoneE164, client);
    const direction = message.fromMe ? "OUT" : "IN";
    const id = await insertMessage(
      {
        conversationId: conversation.id,
        externalId: message.externalId,
        direction,
        type: message.type,
        body: message.body,
        sendStatus: message.fromMe ? "SENT" : null,
        source: message.fromMe ? "PHONE" : "CUSTOMER",
        waTimestamp: message.timestamp,
      },
      client,
    );
    if (id === null) return null;
    await touchConversation(conversation.id, { preview: message.body, direction, incrementUnread: !message.fromMe }, client);
    return { conversationId: conversation.id, messageId: id, direction };
  });
}
