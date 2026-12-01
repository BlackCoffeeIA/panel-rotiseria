import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/PageHeader";
import { ProductsView } from "@/components/products/ProductsView";
import { can } from "@/lib/auth/permissions";
import { requirePagePermission } from "@/lib/auth/session";
import { listCategories, listProducts, productStats } from "@/lib/repositories/catalog";

export const metadata: Metadata = { title: "Productos" };

export default async function ProductsPage() {
  const session = await requirePagePermission("products:read");
  const [categories, products, stats] = await Promise.all([listCategories(), listProducts(), productStats()]);

  return (
    <>
      <PageHeader icon="products" title="Productos" subtitle="Gestioná el menú, precios y disponibilidad" />
      <ProductsView categories={categories} products={products} stats={stats} canWrite={can(session.user.role, "products:write")} />
    </>
  );
}
