import type { Metadata } from "next";
import { OrdersView } from "@/components/orders/OrdersView";
import { can } from "@/lib/auth/permissions";
import { requirePagePermission } from "@/lib/auth/session";
import { listPaymentMethods } from "@/lib/repositories/settings";

export const metadata: Metadata = { title: "Pedidos" };

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ pedido?: string }> }) {
  const session = await requirePagePermission("orders:read");
  const { pedido } = await searchParams;
  const role = session.user.role;
  const paymentMethods = (await listPaymentMethods()).filter((method) => method.isEnabled).map(({ code, name }) => ({ code, name }));
  return (
    <OrdersView
      permissions={{ canWrite: can(role, "orders:write"), canPay: can(role, "payments:write"), canCancelLate: can(role, "orders:cancel-late") }}
      paymentMethods={paymentMethods}
      initialSelectedId={Number(pedido) || null}
    />
  );
}
