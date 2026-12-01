import { NextResponse } from "next/server";
import { internalHandler } from "@/lib/auth/internal";
import { describeHours, isOpenAt } from "@/lib/business-hours";
import { OFFERED_PAYMENT_CODES, transferReady } from "@/lib/payments";
import { listOrderCatalog } from "@/lib/repositories/orders";
import { getBusinessSettings, listBusinessHours, listDeliveryZones, listPaymentMethods } from "@/lib/repositories/settings";

/**
 * Datos del negocio y menú vigente para la IA del bot (fuente de verdad: la base). Solo productos visibles en WhatsApp,
 * con disponibilidad efectiva. Los precios van en centavos; la IA no puede inventarlos.
 */
export const GET = internalHandler(async () => {
  const [settings, hours, zones, paymentMethods, catalog] = await Promise.all([
    getBusinessSettings(),
    listBusinessHours(),
    listDeliveryZones(),
    listPaymentMethods(),
    listOrderCatalog(),
  ]);
  const now = new Date();
  // Sin alias ni CBU la IA no ofrece transferencia (no tendría qué datos mandar).
  const transfer = settings && transferReady(settings.transfer) ? settings.transfer : null;
  return NextResponse.json({
    now: now.toISOString(),
    openNow: isOpenAt(hours, now),
    business: {
      name: settings?.businessName ?? "",
      address: settings?.address ?? "",
      minOrderCents: settings?.minOrderCents ?? 0,
      prepTimeMinutes: settings?.prepTimeMinutes ?? 0,
      deliveryTimeMinutes: settings?.deliveryTimeMinutes ?? 0,
      pickupEnabled: settings?.pickupEnabled ?? false,
      deliveryEnabled: settings?.deliveryEnabled ?? false,
      deliveryZonesEnabled: settings?.deliveryZonesEnabled ?? true,
    },
    hours: describeHours(hours),
    // Con las zonas apagadas no se ofrece ninguna: el envío es sin cargo.
    zones: (settings?.deliveryZonesEnabled === false ? [] : zones.filter((zone) => zone.isActive)).map(({ id, name, feeCents, estimatedMinutes }) => ({ id, name, feeCents, estimatedMinutes })),
    paymentMethods: paymentMethods
      .filter((method) => method.isEnabled && OFFERED_PAYMENT_CODES.includes(method.code) && (method.code !== "TRANSFER" || transfer))
      .map(({ code, name }) => ({ code, name })),
    transfer,
    products: catalog
      .filter((product) => product.isVisibleWhatsapp)
      .map((product) => ({
        id: product.id,
        category: product.categoryName,
        name: product.name,
        description: product.description,
        type: product.productType,
        available: product.isAvailable,
        priceCents: product.variants.length > 0 ? null : product.basePriceCents,
        variants: product.variants.map((v) => ({ id: v.id, name: v.name, priceCents: v.priceCents, available: v.isAvailable })),
        extras: product.extras.filter((e) => e.isAvailable).map((e) => ({ id: e.id, name: e.name, priceCents: e.priceCents })),
        comboComponents: product.comboComponents,
      })),
  });
});
