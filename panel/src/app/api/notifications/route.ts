import { apiHandler } from "@/lib/auth/api";
import { can } from "@/lib/auth/permissions";
import { jsonWithEtag } from "@/lib/http";
import { buildNotifications, NOTIFICATION_KIND_PERMISSION, NOTIFICATIONS_LIST_LIMIT, NOTIFICATIONS_PER_KIND, type NotificationKind, type NotificationsSnapshot } from "@/lib/notifications";
import {
  aiBudgetSource,
  listNotifications,
  needsHumanSource,
  newWhatsAppOrdersSource,
  pendingTransfersSource,
  recordNotifications,
  sendProblemsSource,
} from "@/lib/repositories/notifications";

/**
 * Campanita: registra lo que está pendiente ahora y devuelve los avisos que el usuario no borró (los resueltos
 * quedan marcados). Cada tipo solo si el rol puede ver lo que muestra.
 */
export const GET = apiHandler({ permission: "notifications:read" }, async (request, { session }) => {
  const { id: userId, role } = session!.user;
  const kinds = (Object.keys(NOTIFICATION_KIND_PERMISSION) as NotificationKind[]).filter((kind) => can(role, NOTIFICATION_KIND_PERMISSION[kind]));
  const allowed = (kind: NotificationKind) => kinds.includes(kind);
  const [needsHuman, newOrders, transfers, sendProblems, ai] = await Promise.all([
    allowed("NEEDS_HUMAN") ? needsHumanSource(NOTIFICATIONS_PER_KIND) : null,
    allowed("NEW_ORDER") ? newWhatsAppOrdersSource(NOTIFICATIONS_PER_KIND) : null,
    allowed("TRANSFER_PENDING") ? pendingTransfersSource(NOTIFICATIONS_PER_KIND) : null,
    allowed("SEND_PROBLEM") ? sendProblemsSource(NOTIFICATIONS_PER_KIND) : null,
    allowed("AI_BUDGET") ? aiBudgetSource() : null,
  ]);
  const pending = buildNotifications({ needsHuman, newOrders, transfers, sendProblems, ai });
  await recordNotifications(pending.items);
  const list = await listNotifications(userId, kinds, new Set(pending.items.map((item) => item.key)), NOTIFICATIONS_LIST_LIMIT);
  const body: NotificationsSnapshot = { items: list.items, total: list.total, pending: pending.total };
  return jsonWithEtag(request, body);
});
