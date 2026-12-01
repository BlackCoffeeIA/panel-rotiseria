import { apiHandler } from "@/lib/auth/api";
import { jsonWithEtag } from "@/lib/http";
import { orderSummary } from "@/lib/repositories/orders";

export const GET = apiHandler({ permission: "orders:read" }, async (request) => {
  return jsonWithEtag(request, await orderSummary());
});
