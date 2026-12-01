import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { jsonWithEtag } from "@/lib/http";
import { isDeliveryType, isOrderStatus, PAYMENT_STATUSES, type PaymentStatus } from "@/lib/orders/status";
import { listOrders, type OrderFilters } from "@/lib/repositories/orders";
import { createOrder } from "@/lib/services/orders";
import { parseCreateOrderInput } from "@/lib/validation/orders";

const LIST_LIMIT = 200;

// Filtros desconocidos se ignoran (no fallan): la URL la arma la propia pantalla.
function parseFilters(params: URLSearchParams): OrderFilters {
  const status = params.get("status");
  const deliveryType = params.get("deliveryType");
  const paymentStatus = params.get("paymentStatus");
  const paymentMethod = params.get("paymentMethod");
  return {
    status: status === "ACTIVE" || isOrderStatus(status) ? status : null,
    deliveryType: isDeliveryType(deliveryType) ? deliveryType : null,
    paymentStatus: (PAYMENT_STATUSES as readonly string[]).includes(paymentStatus ?? "") ? (paymentStatus as PaymentStatus) : null,
    paymentMethod: paymentMethod && /^[A-Z_]{2,40}$/.test(paymentMethod) ? paymentMethod : null,
    q: params.get("q")?.slice(0, 80) ?? null,
  };
}

export const GET = apiHandler({ permission: "orders:read" }, async (request) => {
  const items = await listOrders(parseFilters(request.nextUrl.searchParams), LIST_LIMIT);
  return jsonWithEtag(request, { items });
});

export const POST = apiHandler({ permission: "orders:write" }, async (request, { session }) => {
  const result = await createOrder(parseCreateOrderInput(await readJson(request)), { id: session!.user.id, role: session!.user.role });
  return NextResponse.json(result, { status: 201 });
});
