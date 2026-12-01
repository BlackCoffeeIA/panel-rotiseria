import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/auth/api";
import { Errors } from "@/lib/errors";
import { findCustomerDetail } from "@/lib/repositories/customers";
import { listCustomerOrders } from "@/lib/repositories/orders";
import { parseRouteId } from "@/lib/validation/fields";

type Params = { id: string };

/** Estadísticas (calculadas desde `orders`) y últimos pedidos del cliente. */
export const GET = apiHandler<Params>({ permission: "orders:read" }, async (_request, { params }) => {
  const id = parseRouteId(params.id);
  const customer = await findCustomerDetail(id);
  if (!customer) throw Errors.notFound("El cliente no existe.");
  const items = await listCustomerOrders(id, 20);
  return NextResponse.json({
    stats: { ordersCount: customer.ordersCount, totalSpentCents: customer.totalSpentCents, lastOrderAt: customer.lastOrderAt },
    items,
  });
});
