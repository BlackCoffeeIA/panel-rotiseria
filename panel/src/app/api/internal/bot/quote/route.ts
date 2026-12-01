import { NextResponse } from "next/server";
import { readJson } from "@/lib/auth/api";
import { internalHandler } from "@/lib/auth/internal";
import { quoteOrder } from "@/lib/services/orders";
import { parseQuoteInput } from "@/lib/validation/orders";

/** Cotización para el bot con las mismas reglas que el panel (solo productos visibles en WhatsApp). No guarda nada. */
export const POST = internalHandler(async (request) => {
  return NextResponse.json(await quoteOrder(parseQuoteInput(await readJson(request)), "WHATSAPP"));
});
