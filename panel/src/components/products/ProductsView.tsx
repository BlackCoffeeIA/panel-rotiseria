"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { CategoryManager } from "@/components/products/CategoryManager";
import { ProductEditor } from "@/components/products/ProductEditor";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import { ConfirmDialog, useToast } from "@/components/ui/overlays";
import { StatCard } from "@/components/ui/StatCard";
import { apiFetch } from "@/lib/client/api";
import { formatCents } from "@/lib/format";
import type { Category, ProductListItem } from "@/lib/repositories/catalog";

interface Props {
  categories: Category[];
  products: ProductListItem[];
  stats: { total: number; available: number; unavailable: number; categories: number };
  canWrite: boolean;
}

function percent(part: number, total: number): string {
  return total === 0 ? "—" : `${Math.round((part / total) * 100)}% del total`;
}

/** Normaliza para buscar sin distinguir acentos ni mayúsculas. */
function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export function ProductsView({ categories, products, stats, canWrite }: Props) {
  const router = useRouter();
  const { toastNode, showToast } = useToast();
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [editor, setEditor] = useState<{ productId: number | null } | null>(null);
  const [managingCategories, setManagingCategories] = useState(false);
  const [archiving, setArchiving] = useState<ProductListItem | null>(null);
  const [busy, setBusy] = useState(false);

  const visible = useMemo(() => {
    const term = normalize(search.trim());
    return products.filter(
      (product) =>
        (categoryId === null || product.categoryId === categoryId) &&
        (!term || normalize(product.name).includes(term) || normalize(product.categoryName).includes(term)),
    );
  }, [products, categoryId, search]);

  async function duplicate(product: ProductListItem) {
    setBusy(true);
    const result = await apiFetch<{ id: number }>(`/api/products/${product.id}/duplicate`, { method: "POST" });
    setBusy(false);
    if (!result.ok) return showToast(result.error.message, "error");
    showToast("Producto duplicado. Quedó como no disponible hasta que lo revises.");
    router.refresh();
    setEditor({ productId: result.data.id });
  }

  async function archive() {
    if (!archiving) return;
    setBusy(true);
    const result = await apiFetch(`/api/products/${archiving.id}?version=${archiving.version}`, { method: "DELETE" });
    setBusy(false);
    setArchiving(null);
    if (!result.ok) return showToast(result.error.message, "error");
    showToast("Producto eliminado del menú.");
    router.refresh();
  }

  const activeCategories = categories.filter((category) => category.isActive);

  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard icon="products" label="Total productos" value={stats.total} />
        <StatCard icon="check-circle" label="Disponibles" value={stats.available} hint={percent(stats.available, stats.total)} tone="green" />
        <StatCard icon="alert" label="Sin stock" value={stats.unavailable} hint={percent(stats.unavailable, stats.total)} tone="orange" />
        <StatCard icon="grid" label="Categorías" value={stats.categories} hint={activeCategories.map((c) => c.name).join(", ")} tone="violet" />
      </div>

      {/* En el celular: buscador a todo el ancho y los dos botones lado a lado debajo. */}
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="relative min-w-60 flex-1 basis-full sm:basis-auto">
          <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar productos por nombre o categoría…"
            aria-label="Buscar productos"
            className="h-11 w-full rounded-control border border-border bg-surface pl-10 pr-3 text-sm placeholder:text-subtle focus:border-brand focus:outline-none"
          />
        </div>
        {canWrite && (
          <>
            <Button icon="tag" onClick={() => setManagingCategories(true)} className="px-3 sm:px-4">
              Categorías
            </Button>
            <Button variant="primary" icon="plus" onClick={() => setEditor({ productId: null })} className="flex-1 whitespace-nowrap sm:flex-none" aria-label="Nuevo producto">
              {/* En el celular el texto corto entra al lado de "Categorías". */}
              <span className="sm:hidden">Producto</span>
              <span className="hidden sm:inline">Nuevo producto</span>
            </Button>
          </>
        )}
      </div>

      <div className="mb-5 flex flex-wrap gap-2" role="tablist" aria-label="Filtrar por categoría">
        {[{ id: null, name: "Todos", productCount: stats.total }, ...activeCategories].map((category) => {
          const active = categoryId === category.id;
          return (
            <button
              key={category.id ?? "all"}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setCategoryId(category.id)}
              className={`h-11 rounded-control border px-4 text-sm font-medium transition-colors ${
                active ? "border-brand bg-brand-soft text-fg" : "border-border bg-surface text-muted shadow-sm hover:bg-surface-2 hover:text-fg"
              }`}
            >
              {category.name} <span className="opacity-75">({category.productCount})</span>
            </button>
          );
        })}
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon="products"
          title={products.length === 0 ? "Todavía no hay productos" : "Sin resultados"}
          description={
            products.length === 0
              ? canWrite
                ? "Cargá el primer producto del menú con el botón “Nuevo producto”."
                : "Un administrador todavía no cargó productos."
              : "Probá con otra búsqueda o categoría."
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {visible.map((product) => (
            <article
              key={product.id}
              className="flex flex-col rounded-card border border-border bg-surface p-4 transition-colors hover:border-brand/60"
            >
              <div className="flex gap-4">
                <div className="relative size-24 shrink-0 overflow-hidden rounded-xl bg-surface-2">
                  {product.imageFile ? (
                    <Image src={`/api/product-images/${product.imageFile}`} alt="" fill sizes="96px" unoptimized className="object-cover" />
                  ) : (
                    <div className="grid h-full place-items-center text-subtle">
                      <Icon name="image" size={28} />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="line-clamp-2 font-semibold leading-snug" title={product.name}>
                    {product.name}
                  </h3>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    <span className="rounded-md bg-brand-soft px-2 py-0.5 text-xs font-medium text-brand">{product.categoryName}</span>
                    {product.productType === "COMBO" && (
                      <span className="rounded-md bg-accent-violet/15 px-2 py-0.5 text-xs font-medium text-accent-violet">Combo</span>
                    )}
                    {product.isFeatured && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning">
                        <Icon name="star" size={12} /> Destacado
                      </span>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="tabular text-xl font-bold">
                      {product.variantCount > 0 && <span className="mr-1 text-xs font-normal text-muted">desde</span>}
                      {formatCents(product.fromPriceCents)}
                    </span>
                    {product.isEffectivelyAvailable ? (
                      <span className="rounded-full bg-success/15 px-2.5 py-0.5 text-xs font-semibold text-success">Disponible</span>
                    ) : (
                      <span className="rounded-full bg-warning/15 px-2.5 py-0.5 text-xs font-semibold text-warning">Sin stock</span>
                    )}
                  </div>
                  {!product.isVisibleWhatsapp && (
                    <p className="mt-1 inline-flex items-center gap-1 text-xs text-subtle">
                      <Icon name="eye-off" size={12} /> Oculto en WhatsApp
                    </p>
                  )}
                </div>
              </div>
              <div className="mt-4 flex gap-2 border-t border-border pt-3">
                <Button icon={canWrite ? "edit" : "search"} className="flex-1" onClick={() => setEditor({ productId: product.id })}>
                  {canWrite ? "Editar" : "Ver"}
                </Button>
                {canWrite && (
                  <>
                    <Button icon="copy" onClick={() => duplicate(product)} disabled={busy} aria-label={`Duplicar ${product.name}`} title="Duplicar" />
                    <Button icon="trash" onClick={() => setArchiving(product)} aria-label={`Eliminar ${product.name}`} title="Eliminar" className="hover:text-danger" />
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {editor && (
        <ProductEditor
          key={editor.productId ?? "new"}
          productId={editor.productId}
          categories={activeCategories}
          products={products}
          canWrite={canWrite}
          onClose={() => setEditor(null)}
          onSaved={(id, message, done) => {
            showToast(message);
            router.refresh();
            if (done) setEditor(null);
            else if (editor.productId === null) setEditor({ productId: id });
          }}
          onError={(message) => showToast(message, "error")}
        />
      )}

      {managingCategories && (
        <CategoryManager
          categories={categories}
          onClose={() => setManagingCategories(false)}
          onChanged={(message) => {
            showToast(message);
            router.refresh();
          }}
          onError={(message) => showToast(message, "error")}
        />
      )}

      {archiving && (
        <ConfirmDialog
          title="Eliminar producto"
          message={`“${archiving.name}” dejará de ofrecerse en el panel y en WhatsApp. Se conserva en el historial de pedidos. Esta acción no se puede deshacer desde el panel.`}
          confirmLabel="Eliminar"
          busy={busy}
          onConfirm={archive}
          onCancel={() => setArchiving(null)}
        />
      )}
      {toastNode}
    </>
  );
}
