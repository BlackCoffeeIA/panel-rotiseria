import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/PageHeader";
import { CustomersView } from "@/components/customers/CustomersView";
import { can } from "@/lib/auth/permissions";
import { requirePagePermission } from "@/lib/auth/session";
import { customerStats, listCustomers } from "@/lib/repositories/customers";
import { listDeliveryZones } from "@/lib/repositories/settings";

export const metadata: Metadata = { title: "Clientes" };

const PAGE_SIZE = 20;

export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; cliente?: string }> }) {
  const session = await requirePagePermission("customers:read");
  const params = await searchParams;
  const q = (params.q ?? "").slice(0, 80);
  const page = Math.max(1, Math.min(10_000, Number(params.page) || 1));

  const [list, stats, zones] = await Promise.all([
    listCustomers({ q, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    customerStats(),
    listDeliveryZones(),
  ]);

  return (
    <>
      <PageHeader icon="customers" title="Clientes" subtitle="Datos de contacto, direcciones de entrega e historial" />
      <CustomersView
        items={list.items}
        total={list.total}
        page={page}
        pageSize={PAGE_SIZE}
        q={q}
        stats={stats}
        zones={zones.filter((zone) => zone.isActive).map((zone) => ({ id: zone.id, name: zone.name }))}
        canWrite={can(session.user.role, "customers:write")}
        initialSelectedId={Number(params.cliente) || null}
      />
    </>
  );
}
