"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { CustomerForm } from "@/components/customers/CustomerForm";
import { CustomerPanel } from "@/components/customers/CustomerPanel";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/overlays";
import { StatCard } from "@/components/ui/StatCard";
import { formatCents, initials } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { isFrequentCustomer } from "@/lib/customer-segments";
import type { CustomerListItem } from "@/lib/repositories/customers";

const dateFormat = new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeZone: "America/Argentina/Buenos_Aires" });

export function CustomersView({
  items,
  total,
  page,
  pageSize,
  q,
  stats,
  zones,
  canWrite,
  initialSelectedId,
}: {
  items: CustomerListItem[];
  total: number;
  page: number;
  pageSize: number;
  q: string;
  stats: { total: number; newThisMonth: number; totalOrders: number; recurringPercent: number | null };
  zones: { id: number; name: string }[];
  canWrite: boolean;
  initialSelectedId: number | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { toastNode, showToast } = useToast();
  const [search, setSearch] = useState(q);
  const [selectedId, setSelectedId] = useState<number | null>(initialSelectedId);
  const [creating, setCreating] = useState(false);
  const pages = Math.max(1, Math.ceil(total / pageSize));

  function navigate(params: { q?: string; page?: number }) {
    const query = new URLSearchParams();
    const nextQ = params.q ?? q;
    if (nextQ) query.set("q", nextQ);
    if ((params.page ?? 1) > 1) query.set("page", String(params.page));
    router.push(`${pathname}${query.size ? `?${query}` : ""}`);
  }

  function onSearch(event: FormEvent) {
    event.preventDefault();
    navigate({ q: search.trim(), page: 1 });
  }

  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard icon="customers" label="Clientes registrados" value={stats.total} tone="pink" />
        <StatCard icon="orders" label="Pedidos totales" value={stats.totalOrders} hint="sin cancelados" tone="orange" />
        <StatCard
          icon="refresh"
          label="Clientes recurrentes"
          value={stats.recurringPercent === null ? "—" : `${stats.recurringPercent} %`}
          hint={stats.recurringPercent === null ? "todavía sin pedidos" : "2 o más pedidos"}
          tone="green"
        />
        <StatCard icon="calendar" label="Nuevos este mes" value={stats.newThisMonth} tone="violet" />
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <form onSubmit={onSearch} className="relative min-w-60 flex-1" role="search">
          <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar cliente por nombre o teléfono…"
            aria-label="Buscar clientes"
            className="h-11 w-full rounded-control border border-border bg-surface pl-10 pr-3 text-sm placeholder:text-subtle focus:border-brand focus:outline-none"
          />
        </form>
        {canWrite && (
          <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
            Nuevo cliente
          </Button>
        )}
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon="customers"
          title={q ? "Sin resultados" : "Todavía no hay clientes"}
          description={q ? `No hay clientes que coincidan con “${q}”.` : "Cargá el primer cliente acá o desde “Nuevo pedido”. Los que escriban por WhatsApp se suman solos."}
        />
      ) : (
        <section className="overflow-hidden rounded-card border border-border bg-surface">
          <div className="overflow-x-auto">
            {/* En el celular el teléfono va debajo del nombre y el último pedido se ve al abrir el cliente: entran Pedidos y Total. */}
            <table className="w-full text-sm sm:min-w-[640px] lg:min-w-[860px]">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-subtle">
                  <th className="px-4 py-3 font-medium">Cliente</th>
                  <th className="hidden px-4 py-3 font-medium sm:table-cell">Teléfono</th>
                  <th className="hidden px-4 py-3 font-medium lg:table-cell">Dirección principal</th>
                  <th className="px-2 py-3 text-right font-medium sm:px-4">Pedidos</th>
                  <th className="hidden px-4 py-3 font-medium sm:table-cell">Último pedido</th>
                  <th className="px-4 py-3 text-right font-medium"><span className="sm:hidden">Total</span><span className="hidden sm:inline">Total gastado</span></th>
                </tr>
              </thead>
              <tbody>
                {items.map((customer) => (
                  <tr
                    key={customer.id}
                    onClick={() => setSelectedId(customer.id)}
                    className={`cursor-pointer border-b border-border/60 last:border-0 hover:bg-surface-2 ${selectedId === customer.id ? "bg-surface-2" : ""}`}
                  >
                    <td className="px-4 py-3">
                      <button type="button" className="flex items-center gap-3 text-left" onClick={() => setSelectedId(customer.id)}>
                        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-3 text-sm font-semibold">{initials(customer.fullName) || "?"}</span>
                        <span>
                          <span className="block font-medium">{customer.fullName}</span>
                          <span className="tabular block whitespace-nowrap text-xs text-muted sm:hidden">{formatPhone(customer.phoneE164)}</span>
                          {isFrequentCustomer(customer.ordersCount) && (
                            <span className="rounded bg-success/15 px-1.5 py-0.5 text-xs font-semibold text-success">Frecuente</span>
                          )}
                        </span>
                      </button>
                    </td>
                    <td className="tabular hidden whitespace-nowrap px-4 py-3 sm:table-cell">{formatPhone(customer.phoneE164)}</td>
                    {/* En la tablet parada la dirección se ve al abrir el cliente: así entran el último pedido y el total. */}
                    <td className="hidden max-w-xs truncate px-4 py-3 text-muted lg:table-cell">{customer.defaultAddress ?? "—"}</td>
                    <td className="tabular px-2 py-3 text-right sm:px-4">{customer.ordersCount}</td>
                    <td className="tabular hidden px-4 py-3 text-muted sm:table-cell">{customer.lastOrderAt ? dateFormat.format(new Date(customer.lastOrderAt)) : "—"}</td>
                    <td className="tabular whitespace-nowrap px-4 py-3 text-right font-medium">{formatCents(customer.totalSpentCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm text-muted">
            <span>
              Mostrando {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} de {total} clientes
            </span>
            {pages > 1 && (
              <div className="flex gap-2">
                <Button disabled={page <= 1} onClick={() => navigate({ page: page - 1 })} aria-label="Página anterior">
                  ‹
                </Button>
                <span className="grid h-11 place-items-center px-2">
                  {page} / {pages}
                </span>
                <Button disabled={page >= pages} onClick={() => navigate({ page: page + 1 })} aria-label="Página siguiente">
                  ›
                </Button>
              </div>
            )}
          </footer>
        </section>
      )}

      {selectedId !== null && (
        <CustomerPanel
          key={selectedId}
          customerId={selectedId}
          zones={zones}
          canWrite={canWrite}
          onClose={() => setSelectedId(null)}
          onChanged={(message) => {
            showToast(message);
            router.refresh();
          }}
          onError={(message) => showToast(message, "error")}
        />
      )}

      {creating && (
        <CustomerForm
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            showToast("Cliente creado.");
            router.refresh();
            setSelectedId(id);
          }}
          onOpenExisting={(id) => {
            setCreating(false);
            setSelectedId(id);
          }}
        />
      )}
      {toastNode}
    </>
  );
}
