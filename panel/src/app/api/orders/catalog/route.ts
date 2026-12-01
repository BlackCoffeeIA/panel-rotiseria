import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/auth/api";
import { listOrderCatalog } from "@/lib/repositories/orders";
import { getBusinessSettings, listDeliveryZones, listPaymentMethods } from "@/lib/repositories/settings";

/** Datos para el formulario de pedidos: catálogo con disponibilidad, zonas activas, métodos de pago y reglas. */
export const GET = apiHandler({ permission: "orders:write" }, async () => {
  const [products, zones, paymentMethods, settings] = await Promise.all([
    listOrderCatalog(),
    listDeliveryZones(),
    listPaymentMethods(),
    getBusinessSettings(),
  ]);
  return NextResponse.json({
    products,
    // Con las zonas apagadas no se ofrece ninguna: el envío es sin cargo.
    zones: settings?.deliveryZonesEnabled === false ? [] : zones.filter((zone) => zone.isActive).map(({ id, name, feeCents }) => ({ id, name, feeCents })),
    paymentMethods: paymentMethods.filter((method) => method.isEnabled).map(({ code, name }) => ({ code, name })),
    rules: {
      minOrderCents: settings?.minOrderCents ?? 0,
      pickupEnabled: settings?.pickupEnabled ?? true,
      deliveryEnabled: settings?.deliveryEnabled ?? true,
      deliveryZonesEnabled: settings?.deliveryZonesEnabled ?? true,
    },
  });
});
