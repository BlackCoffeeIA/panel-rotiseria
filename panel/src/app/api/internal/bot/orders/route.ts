import { NextResponse } from "next/server";
import { readJson } from "@/lib/auth/api";
import { internalHandler } from "@/lib/auth/internal";
import { createBotOrder } from "@/lib/services/orders";
import { parseBotOrderInput } from "@/lib/validation/orders";

/** Pedido confirmado por el cliente en WhatsApp. Entra como NEW (lo confirma una persona). 409 PRICE_CHANGED si el total cambió. */
export const POST = internalHandler(async (request) => {
  return NextResponse.json(await createBotOrder(parseBotOrderInput(await readJson(request))), { status: 201 });
});
