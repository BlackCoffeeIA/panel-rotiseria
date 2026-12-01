import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { quoteOrder } from "@/lib/services/orders";
import { parseQuoteInput } from "@/lib/validation/orders";

/** Calcula el total con precios del catálogo sin guardar nada (vista previa del formulario). */
export const POST = apiHandler({ permission: "orders:write" }, async (request) => {
  return NextResponse.json(await quoteOrder(parseQuoteInput(await readJson(request))));
});
