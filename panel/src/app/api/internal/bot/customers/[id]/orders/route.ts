import { NextResponse } from "next/server";
import { internalHandler } from "@/lib/auth/internal";
import { STATUS_LABELS } from "@/lib/orders/status";
import { listCustomerOrders } from "@/lib/repositories/orders";
import { parseRouteId } from "@/lib/validation/fields";

/** Últimos pedidos del cliente vinculado a la conversación (para "¿cómo va mi pedido?"). Sin importes de otros clientes. */
export const GET = internalHandler<{ id: string }>(async (_request, params) => {
  const orders = await listCustomerOrders(parseRouteId(params.id), 5);
  return NextResponse.json({
    items: orders.map((order) => ({ number: order.number, status: order.status, statusLabel: STATUS_LABELS[order.status], deliveryType: order.deliveryType, totalCents: order.totalCents, createdAt: order.createdAt })),
  });
});
