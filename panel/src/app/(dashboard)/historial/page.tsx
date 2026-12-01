import type { Metadata } from "next";
import { HistoryView } from "@/components/history/HistoryView";
import { PageHeader } from "@/components/layout/PageHeader";
import { can } from "@/lib/auth/permissions";
import { requirePagePermission } from "@/lib/auth/session";
import { HISTORY_PAGE_SIZE, parseHistoryFilters } from "@/lib/orders/history";
import { listOrderHistory, listStatusChanges } from "@/lib/repositories/orders";
import { listPaymentMethods } from "@/lib/repositories/settings";
import { listUsers } from "@/lib/repositories/users";

export const metadata: Metadata = { title: "Historial" };

export default async function HistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePagePermission("history:read");
  const raw = await searchParams;
  const filters = parseHistoryFilters(Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value])));
  const page = { limit: HISTORY_PAGE_SIZE, offset: (filters.page - 1) * HISTORY_PAGE_SIZE };

  const [orders, changes, users, paymentMethods] = await Promise.all([
    filters.view === "orders" ? listOrderHistory(filters, page) : null,
    filters.view === "changes" ? listStatusChanges(filters, page) : null,
    filters.view === "changes" ? listUsers() : [],
    listPaymentMethods(),
  ]);

  return (
    <>
      <PageHeader icon="history" title="Historial" subtitle="Pedidos anteriores y auditoría de cambios de estado" />
      <HistoryView
        filters={filters}
        orders={orders}
        changes={changes}
        pageSize={HISTORY_PAGE_SIZE}
        users={users.map((user) => ({ id: user.id, name: user.displayName, isActive: user.isActive }))}
        paymentMethods={paymentMethods.filter((method) => method.isEnabled).map(({ code, name }) => ({ code, name }))}
        canPay={can(session.user.role, "payments:write")}
      />
    </>
  );
}
