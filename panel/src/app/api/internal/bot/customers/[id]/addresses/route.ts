import { NextResponse } from "next/server";
import { internalHandler } from "@/lib/auth/internal";
import { listAddresses } from "@/lib/repositories/customers";
import { getBusinessSettings, listDeliveryZones } from "@/lib/repositories/settings";
import { parseRouteId } from "@/lib/validation/fields";

/**
 * Direcciones guardadas del cliente vinculado a la conversación (para no volver a pedirlas en un delivery). La zona solo
 * va si las zonas están encendidas y sigue activa; si no, la IA la pregunta como siempre.
 */
export const GET = internalHandler<{ id: string }>(async (_request, params) => {
  const [addresses, settings, zones] = await Promise.all([listAddresses(parseRouteId(params.id)), getBusinessSettings(), listDeliveryZones()]);
  const zonesEnabled = settings?.deliveryZonesEnabled !== false;
  const activeZones = new Set(zones.filter((zone) => zone.isActive).map((zone) => zone.id));
  return NextResponse.json({
    items: addresses.map((address) => {
      const zoneId = zonesEnabled && address.zoneId !== null && activeZones.has(address.zoneId) ? address.zoneId : null;
      return {
        street: address.street,
        details: address.details,
        deliveryInstructions: address.deliveryInstructions,
        zoneId,
        zoneName: zoneId === null ? null : address.zoneName,
        isDefault: address.isDefault,
      };
    }),
  });
});
