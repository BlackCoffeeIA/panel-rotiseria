import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { recordPayment } from "@/lib/services/orders";
import { parsePaymentInput } from "@/lib/validation/orders";
import { parseRouteId } from "@/lib/validation/fields";

type Params = { id: string };

export const POST = apiHandler<Params>({ permission: "payments:write" }, async (request, { session, params }) => {
  const result = await recordPayment(parseRouteId(params.id), parsePaymentInput(await readJson(request)), session!.user.id);
  return NextResponse.json(result, { status: 201 });
});
