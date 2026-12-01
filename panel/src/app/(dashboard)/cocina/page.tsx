import type { Metadata } from "next";
import { Clock } from "@/components/layout/Clock";
import { PageHeader } from "@/components/layout/PageHeader";
import { KitchenBoard } from "@/components/kitchen/KitchenBoard";
import { can } from "@/lib/auth/permissions";
import { requirePagePermission } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Cocina" };

export default async function KitchenPage() {
  const session = await requirePagePermission("kitchen:read");
  return (
    <>
      <PageHeader icon="kitchen" title="Cocina" subtitle="Mové los pedidos arrastrando la tarjeta o con su botón" actions={<Clock />} />
      {/* Solo cambia qué se muestra: los datos ya llegan reducidos desde el servidor para KITCHEN. */}
      <KitchenBoard fullDetails={can(session.user.role, "orders:read")} />
    </>
  );
}
