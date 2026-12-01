import "server-only";
import { withTransaction } from "@/lib/db/pool";
import { AppError, Errors, isUniqueViolation } from "@/lib/errors";
import { insertAudit } from "@/lib/repositories/audit";
import {
  cancelOutbound,
  clearNeedsHuman,
  findConversation,
  findMessageByRequestId,
  insertOutbound,
  insertPanelMessage,
  lockConversation,
  lockOutboundByMessage,
  linkTargetsExist,
  requeueOutbound,
  requestWhatsAppAction,
  setConversationMode,
  touchAfterReply,
  updateConversationLinks,
  type ConversationDetail,
} from "@/lib/repositories/chats";
import { insertOutboxEvent } from "@/lib/repositories/outbox";

export async function getConversation(id: number): Promise<ConversationDetail> {
  const conversation = await findConversation(id);
  if (!conversation) throw Errors.notFound("La conversación no existe.");
  return conversation;
}

/**
 * Mensaje escrito en el panel: se registra PENDING + envío en cola + evento en el outbox, en la misma
 * transacción. Aparece como "enviado" recién cuando el bot lo confirma. Con la misma Idempotency-Key,
 * un reintento (doble clic, corte de red) devuelve el mismo mensaje sin crear otro.
 */
export async function sendPanelMessage(
  conversationId: number,
  body: string,
  requestKey: string,
  actorId: number,
): Promise<{ messageId: number; duplicate: boolean }> {
  try {
    return await withTransaction(async (client) => {
      const existing = await findMessageByRequestId(requestKey, client);
      if (existing) {
        if (existing.conversationId !== conversationId) throw Errors.badRequest("La Idempotency-Key ya se usó en otra conversación.");
        return { messageId: existing.id, duplicate: true };
      }
      const conversation = await lockConversation(conversationId, client);
      if (!conversation) throw Errors.notFound("La conversación no existe.");
      const messageId = await insertPanelMessage({ conversationId, body, authorUserId: actorId, clientRequestId: requestKey }, client);
      const outboundId = await insertOutbound({ messageId, conversationId, toJid: conversation.waJid, body }, client);
      await insertOutboxEvent(
        {
          eventType: "message.send_requested",
          aggregateType: "message",
          aggregateId: messageId,
          idempotencyKey: `message:${messageId}:send`,
          payload: { messageId, outboundId, conversationId },
        },
        client,
      );
      await touchAfterReply(conversationId, body, client);
      // Si una persona escribe en una conversación con IA, la IA se calla en ese chat.
      if (conversation.mode === "AI") {
        await setConversationMode(conversationId, "HUMAN", client);
        await insertAudit(
          { actorUserId: actorId, action: "conversation.mode", entityType: "conversation", entityId: conversationId, after: { mode: "HUMAN", reason: "Respuesta desde el panel" } },
          client,
        );
      }
      await clearNeedsHuman(conversationId, client);
      return { messageId, duplicate: false };
    });
  } catch (error) {
    // Dos pedidos simultáneos con la misma clave: el segundo devuelve el mensaje del primero.
    if (isUniqueViolation(error, "messages_client_request_id_key")) {
      const existing = await withTransaction((client) => findMessageByRequestId(requestKey, client));
      if (existing) return { messageId: existing.id, duplicate: true };
    }
    throw error;
  }
}

/**
 * Reintento manual de un envío sin más reintentos (DEAD) o incierto (UNCERTAIN).
 * Un envío incierto pudo haber llegado: exige confirmación explícita para no duplicarlo.
 */
export async function retryMessage(messageId: number, confirmUncertain: boolean, actorId: number): Promise<void> {
  await withTransaction(async (client) => {
    const outbound = await lockOutboundByMessage(messageId, client);
    if (!outbound) throw Errors.notFound("El mensaje no tiene un envío asociado.");
    if (!["DEAD", "UNCERTAIN", "SKIPPED", "CANCELLED"].includes(outbound.status)) {
      throw new AppError("NOT_RETRYABLE", 422, "Este mensaje no necesita reintento.");
    }
    if (outbound.status === "UNCERTAIN" && !confirmUncertain) {
      throw new AppError(
        "CONFIRMATION_REQUIRED",
        422,
        "Este mensaje pudo haber llegado. Revisá en WhatsApp antes de reenviarlo y confirmá el reenvío.",
      );
    }
    await requeueOutbound(outbound.id, messageId, client);
    await insertOutboxEvent(
      {
        eventType: "message.send_requested",
        aggregateType: "message",
        aggregateId: messageId,
        idempotencyKey: `message:${messageId}:retry:${Date.now()}`,
        payload: { messageId, outboundId: outbound.id, conversationId: outbound.conversationId, retry: true },
      },
      client,
    );
    await insertAudit({ actorUserId: actorId, action: "message.retry", entityType: "message", entityId: messageId, before: { status: outbound.status } }, client);
  });
}

/** Descartar un envío pendiente de decisión: no se enviará. */
export async function discardMessage(messageId: number, actorId: number): Promise<void> {
  await withTransaction(async (client) => {
    const outbound = await lockOutboundByMessage(messageId, client);
    if (!outbound) throw Errors.notFound("El mensaje no tiene un envío asociado.");
    if (!["DEAD", "UNCERTAIN", "PENDING", "FAILED", "SKIPPED"].includes(outbound.status)) {
      throw new AppError("NOT_DISCARDABLE", 422, "Este mensaje ya no se puede descartar.");
    }
    await cancelOutbound(outbound.id, messageId, "Descartado desde el panel.", client);
    await insertAudit({ actorUserId: actorId, action: "message.discard", entityType: "message", entityId: messageId, before: { status: outbound.status } }, client);
  });
}

export interface ConversationPatch {
  customerId?: number | null;
  orderId?: number | null;
  mode?: "AI" | "HUMAN";
  /** Solo `false`: una persona marca la conversación como atendida. */
  needsHuman?: false;
}

/** Vincula cliente/pedido (null desvincula), cambia el modo IA/HUMANO o marca la conversación como atendida. */
export async function updateConversation(id: number, patch: ConversationPatch, actorId: number): Promise<number> {
  return withTransaction(async (client) => {
    const current = await lockConversation(id, client);
    if (!current) throw Errors.notFound("La conversación no existe.");
    let version = 0;
    if (patch.customerId !== undefined || patch.orderId !== undefined) {
      const links = { customerId: patch.customerId, orderId: patch.orderId };
      const exists = await linkTargetsExist(links, client);
      if (!exists.customer) throw Errors.validation({ customerId: "El cliente no existe." });
      if (!exists.order) throw Errors.validation({ orderId: "El pedido no existe." });
      version = await updateConversationLinks(id, links, client);
      await insertAudit({ actorUserId: actorId, action: "conversation.link", entityType: "conversation", entityId: id, after: links }, client);
    }
    if (patch.mode && patch.mode !== current.mode) {
      version = await setConversationMode(id, patch.mode, client);
      await insertAudit({ actorUserId: actorId, action: "conversation.mode", entityType: "conversation", entityId: id, before: { mode: current.mode }, after: { mode: patch.mode } }, client);
    }
    if (patch.needsHuman === false) {
      await clearNeedsHuman(id, client);
      await insertAudit({ actorUserId: actorId, action: "conversation.attended", entityType: "conversation", entityId: id }, client);
    }
    return version;
  });
}

/** Orden para el bot: la ejecuta en ~2 s si está en línea. Solo ADMIN (whatsapp:connect). */
export async function requestConnectionAction(action: "LOGOUT" | "RECONNECT", actorId: number): Promise<void> {
  await withTransaction(async (client) => {
    await requestWhatsAppAction(action, actorId, client);
    await insertAudit({ actorUserId: actorId, action: `whatsapp.${action.toLowerCase()}`, entityType: "whatsapp", entityId: 1 }, client);
  });
}
