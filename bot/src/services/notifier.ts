import type { BotConfig } from "../config.js";
import { query, withTransaction } from "../db.js";
import { firstName, renderTemplate } from "../lib/template.js";
import { log } from "../log.js";
import { touchConversation, upsertConversation } from "../repositories/messaging.js";
import { businessName, enqueueNotification, findCustomerConversation, findOrderForNotification, findTemplate } from "../repositories/orders.js";
import { phoneToJid } from "../whatsapp/jid.js";
import type { StreamEvent } from "./stream-consumer.js";

/** Cada aviso se manda solo si su plantilla está activa (se elige en Configuración → WhatsApp). */
const RULES: { to: string; deliveryType?: "DELIVERY" | "PICKUP"; template: string }[] = [
  { to: "CONFIRMED", template: "ORDER_CONFIRMED" },
  { to: "READY", deliveryType: "PICKUP", template: "ORDER_READY_PICKUP" },
  { to: "OUT_FOR_DELIVERY", deliveryType: "DELIVERY", template: "ORDER_OUT_FOR_DELIVERY" },
];

export type NotifyResult = "queued" | "duplicate" | `skipped:${string}`;

/**
 * Aviso automático por cambio de estado. Idempotente por `notify:order:{id}:{estado}`: reprocesar el evento
 * no genera un segundo mensaje. Solo avisa si el pedido sigue en ese estado y el evento es reciente.
 */
export async function handleOrderEvent(event: StreamEvent, config: BotConfig): Promise<NotifyResult> {
  if (event.type !== "order.status_changed") return "skipped:other_event";
  if (!config.notificationsEnabled) return "skipped:disabled";
  const to = String(event.payload.to ?? "");
  const deliveryType = String(event.payload.deliveryType ?? "");
  const rule = RULES.find((r) => r.to === to && (!r.deliveryType || r.deliveryType === deliveryType));
  if (!rule) return "skipped:no_rule";
  if (Date.now() - event.createdAt.getTime() > config.notifyMaxAgeMinutes * 60_000) return "skipped:too_old";

  const orderId = Number(event.payload.orderId ?? event.aggregateId);
  const order = await findOrderForNotification(orderId);
  if (!order || order.status !== to) return "skipped:status_changed";
  const template = await findTemplate(rule.template);
  if (!template?.isEnabled) return "skipped:template_disabled";

  const body = renderTemplate(template.body, { nombre: firstName(order.customerName), pedido: String(order.number), negocio: await businessName() });
  const queued = await withTransaction(async (client) => {
    // Si el cliente ya tiene un chat (también "@lid"), el aviso va ahí; si no, se abre uno con su número.
    let conversation = await findCustomerConversation(order.customerId, order.customerPhone, client);
    if (!conversation) {
      const jid = phoneToJid(order.customerPhone);
      const opened = await upsertConversation({ jid, phoneE164: order.customerPhone, profileName: null }, client);
      if (opened.customerId === null) {
        await query("UPDATE conversations SET customer_id = $2 WHERE id = $1 AND customer_id IS NULL", [opened.id, order.customerId], client);
      }
      conversation = { id: opened.id, jid };
    }
    const jid = conversation.jid;
    const created = await enqueueNotification(
      { conversationId: conversation.id, toJid: jid, body, templateCode: rule.template, orderId: order.id, idempotencyKey: `notify:order:${order.id}:${to}` },
      client,
    );
    if (created) await touchConversation(conversation.id, { preview: body, direction: "OUT", incrementUnread: false }, client);
    return created;
  });
  log.info({ orderId: order.id, template: rule.template, queued }, "aviso de pedido");
  return queued ? "queued" : "duplicate";
}
