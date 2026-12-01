import "server-only";
import { query, type Queryable } from "@/lib/db/pool";
import type { ProductType } from "@/lib/validation/catalog";

// ---------- Tipos ----------

export interface Category {
  id: number;
  name: string;
  slug: string;
  sortOrder: number;
  isActive: boolean;
  productCount: number;
}

export interface PricedOption {
  id: number;
  name: string;
  priceCents: number;
  isAvailable: boolean;
}

export interface ProductListItem {
  id: number;
  categoryId: number;
  categoryName: string;
  productType: ProductType;
  name: string;
  description: string;
  imageFile: string | null;
  basePriceCents: number;
  /** Precio mínimo entre variantes disponibles (o el base si no tiene variantes). */
  fromPriceCents: number;
  variantCount: number;
  isAvailable: boolean;
  /** Disponible de verdad: el producto y, si es combo, todos sus componentes. */
  isEffectivelyAvailable: boolean;
  isFeatured: boolean;
  isVisibleWhatsapp: boolean;
  version: number;
  updatedAt: Date;
}

export interface ComboItem {
  productId: number;
  productName: string;
  variantId: number | null;
  variantName: string | null;
  quantity: number;
  isAvailable: boolean;
}

export interface PriceChange {
  id: number;
  entityType: "PRODUCT" | "VARIANT" | "EXTRA";
  label: string;
  oldPriceCents: number | null;
  newPriceCents: number | null;
  changedAt: Date;
  changedByName: string | null;
}

export interface ProductDetail extends ProductListItem {
  ingredients: string;
  variants: PricedOption[];
  extras: PricedOption[];
  comboItems: ComboItem[];
  priceHistory: PriceChange[];
}

/** Fila mínima para edición con bloqueo. */
export interface ProductLockRow {
  id: number;
  name: string;
  productType: ProductType;
  basePriceCents: number;
  imageFile: string | null;
  version: number;
  archived: boolean;
}

// ---------- Categorías ----------

export async function listCategories(db?: Queryable): Promise<Category[]> {
  const result = await query<{ id: string; name: string; slug: string; sort_order: number; is_active: boolean; product_count: string }>(
    `SELECT c.id, c.name, c.slug, c.sort_order, c.is_active,
            count(p.id) FILTER (WHERE p.archived_at IS NULL) AS product_count
       FROM categories c
       LEFT JOIN products p ON p.category_id = c.id
      WHERE c.archived_at IS NULL
      GROUP BY c.id
      ORDER BY c.sort_order, c.name`,
    [],
    db,
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    name: row.name,
    slug: row.slug,
    sortOrder: row.sort_order,
    isActive: row.is_active,
    productCount: Number(row.product_count),
  }));
}

export async function insertCategory(input: { name: string; slug: string; sortOrder: number; isActive: boolean }, db?: Queryable): Promise<number> {
  const result = await query<{ id: string }>(
    "INSERT INTO categories (name, slug, sort_order, is_active) VALUES ($1, $2, $3, $4) RETURNING id",
    [input.name, input.slug, input.sortOrder, input.isActive],
    db,
  );
  return Number(result.rows[0]!.id);
}

export async function updateCategoryRow(
  id: number,
  input: { name: string; slug: string; sortOrder: number; isActive: boolean },
  db?: Queryable,
): Promise<boolean> {
  const result = await query(
    "UPDATE categories SET name = $2, slug = $3, sort_order = $4, is_active = $5 WHERE id = $1 AND archived_at IS NULL",
    [id, input.name, input.slug, input.sortOrder, input.isActive],
    db,
  );
  return (result.rowCount ?? 0) > 0;
}

/** Categoría vigente (no borrada). */
export async function categoryExists(id: number, db?: Queryable): Promise<boolean> {
  const result = await query("SELECT 1 FROM categories WHERE id = $1 AND archived_at IS NULL", [id], db);
  return (result.rowCount ?? 0) > 0;
}

/** Bloquea una categoría vigente para borrarla. */
export async function lockCategory(id: number, db?: Queryable): Promise<{ name: string } | null> {
  const result = await query<{ name: string }>("SELECT name FROM categories WHERE id = $1 AND archived_at IS NULL FOR UPDATE", [id], db);
  return result.rows[0] ?? null;
}

/** Productos vigentes de la categoría (los archivados quedan en ella). */
export async function listActiveProductsInCategory(categoryId: number, db?: Queryable): Promise<{ id: number; name: string }[]> {
  const result = await query<{ id: string; name: string }>(
    "SELECT id, name FROM products WHERE category_id = $1 AND archived_at IS NULL ORDER BY id FOR UPDATE",
    [categoryId],
    db,
  );
  return result.rows.map((row) => ({ id: Number(row.id), name: row.name }));
}

/** Nombres de productos vigentes que ya existen en la categoría destino (chocarían al mover). */
export async function productNamesTakenIn(categoryId: number, names: string[], db?: Queryable): Promise<string[]> {
  const result = await query<{ name: string }>(
    "SELECT name FROM products WHERE category_id = $1 AND archived_at IS NULL AND lower(name) = ANY ($2::text[]) ORDER BY name",
    [categoryId, names.map((name) => name.toLowerCase())],
    db,
  );
  return result.rows.map((row) => row.name);
}

/** Pasa los productos vigentes a otra categoría; sube `version` para que una edición abierta dé conflicto. */
export async function moveActiveProducts(fromCategoryId: number, toCategoryId: number, db?: Queryable): Promise<number> {
  const result = await query(
    "UPDATE products SET category_id = $2, version = version + 1 WHERE category_id = $1 AND archived_at IS NULL",
    [fromCategoryId, toCategoryId],
    db,
  );
  return result.rowCount ?? 0;
}

export async function archiveCategoryRow(id: number, db?: Queryable): Promise<void> {
  await query("UPDATE categories SET archived_at = now(), is_active = false WHERE id = $1", [id], db);
}

// ---------- Productos: lectura ----------

const PRODUCT_LIST_SELECT = `
  SELECT p.id, p.category_id, c.name AS category_name, p.product_type, p.name, p.description,
         p.image_file, p.base_price_cents, p.is_available, p.is_featured, p.is_visible_whatsapp,
         p.version, p.updated_at,
         coalesce(v.min_price, p.base_price_cents) AS from_price_cents,
         coalesce(v.variant_count, 0) AS variant_count,
         p.is_available AND coalesce(ci.all_available, true) AS effectively_available
    FROM products p
    JOIN categories c ON c.id = p.category_id
    LEFT JOIN LATERAL (
      SELECT min(price_cents) FILTER (WHERE is_available) AS min_price, count(*) AS variant_count
        FROM product_variants WHERE product_id = p.id
    ) v ON true
    LEFT JOIN LATERAL (
      SELECT bool_and(ip.is_available AND ip.archived_at IS NULL) AS all_available
        FROM product_combo_items i JOIN products ip ON ip.id = i.item_product_id
       WHERE i.combo_product_id = p.id
    ) ci ON true`;

interface ProductListRow {
  id: string;
  category_id: string;
  category_name: string;
  product_type: ProductType;
  name: string;
  description: string;
  image_file: string | null;
  base_price_cents: string;
  is_available: boolean;
  is_featured: boolean;
  is_visible_whatsapp: boolean;
  version: number;
  updated_at: Date;
  from_price_cents: string;
  variant_count: string;
  effectively_available: boolean;
}

function toListItem(row: ProductListRow): ProductListItem {
  return {
    id: Number(row.id),
    categoryId: Number(row.category_id),
    categoryName: row.category_name,
    productType: row.product_type,
    name: row.name,
    description: row.description,
    imageFile: row.image_file,
    basePriceCents: Number(row.base_price_cents),
    fromPriceCents: Number(row.from_price_cents),
    variantCount: Number(row.variant_count),
    isAvailable: row.is_available,
    isEffectivelyAvailable: row.effectively_available,
    isFeatured: row.is_featured,
    isVisibleWhatsapp: row.is_visible_whatsapp,
    version: row.version,
    updatedAt: row.updated_at,
  };
}

export async function listProducts(filters: { categoryId?: number | null; q?: string | null } = {}, db?: Queryable): Promise<ProductListItem[]> {
  const conditions = ["p.archived_at IS NULL"];
  const values: unknown[] = [];
  if (filters.categoryId) {
    values.push(filters.categoryId);
    conditions.push(`p.category_id = $${values.length}`);
  }
  if (filters.q) {
    values.push(`%${filters.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`);
    conditions.push(`(p.name ILIKE $${values.length} OR c.name ILIKE $${values.length})`);
  }
  const result = await query<ProductListRow>(
    `${PRODUCT_LIST_SELECT} WHERE ${conditions.join(" AND ")} ORDER BY c.sort_order, p.sort_order, p.name`,
    values,
    db,
  );
  return result.rows.map(toListItem);
}

export async function findProductDetail(id: number, db?: Queryable): Promise<ProductDetail | null> {
  const base = await query<ProductListRow & { ingredients: string }>(
    `${PRODUCT_LIST_SELECT.replace("p.description,", "p.description, p.ingredients,")} WHERE p.id = $1 AND p.archived_at IS NULL`,
    [id],
    db,
  );
  const row = base.rows[0];
  if (!row) return null;

  const [variants, extras, comboItems, history] = await Promise.all([
    query<{ id: string; name: string; price_cents: string; is_available: boolean }>(
      "SELECT id, name, price_cents, is_available FROM product_variants WHERE product_id = $1 ORDER BY sort_order, id",
      [id],
      db,
    ),
    query<{ id: string; name: string; price_cents: string; is_available: boolean }>(
      "SELECT id, name, price_cents, is_available FROM product_extras WHERE product_id = $1 ORDER BY sort_order, id",
      [id],
      db,
    ),
    query<{ product_id: string; product_name: string; variant_id: string | null; variant_name: string | null; quantity: number; is_available: boolean }>(
      `SELECT i.item_product_id AS product_id, ip.name AS product_name, i.item_variant_id AS variant_id,
              iv.name AS variant_name, i.quantity, ip.is_available AND ip.archived_at IS NULL AS is_available
         FROM product_combo_items i
         JOIN products ip ON ip.id = i.item_product_id
         LEFT JOIN product_variants iv ON iv.id = i.item_variant_id
        WHERE i.combo_product_id = $1
        ORDER BY i.sort_order, i.id`,
      [id],
      db,
    ),
    query<{ id: string; entity_type: PriceChange["entityType"]; label: string; old_price_cents: string | null; new_price_cents: string | null; changed_at: Date; changed_by_name: string | null }>(
      `SELECT h.id, h.entity_type, h.label, h.old_price_cents, h.new_price_cents, h.changed_at, u.display_name AS changed_by_name
         FROM price_history h LEFT JOIN users u ON u.id = h.changed_by
        WHERE h.product_id = $1
        ORDER BY h.changed_at DESC, h.id DESC
        LIMIT 20`,
      [id],
      db,
    ),
  ]);

  const toOption = (r: { id: string; name: string; price_cents: string; is_available: boolean }): PricedOption => ({
    id: Number(r.id),
    name: r.name,
    priceCents: Number(r.price_cents),
    isAvailable: r.is_available,
  });

  return {
    ...toListItem(row),
    ingredients: row.ingredients,
    variants: variants.rows.map(toOption),
    extras: extras.rows.map(toOption),
    comboItems: comboItems.rows.map((r) => ({
      productId: Number(r.product_id),
      productName: r.product_name,
      variantId: r.variant_id ? Number(r.variant_id) : null,
      variantName: r.variant_name,
      quantity: r.quantity,
      isAvailable: r.is_available,
    })),
    priceHistory: history.rows.map((r) => ({
      id: Number(r.id),
      entityType: r.entity_type,
      label: r.label,
      oldPriceCents: r.old_price_cents === null ? null : Number(r.old_price_cents),
      newPriceCents: r.new_price_cents === null ? null : Number(r.new_price_cents),
      changedAt: r.changed_at,
      changedByName: r.changed_by_name,
    })),
  };
}

export async function productStats(db?: Queryable) {
  const result = await query<{ total: string; available: string; unavailable: string; categories: string }>(
    `SELECT count(*) FILTER (WHERE archived_at IS NULL) AS total,
            count(*) FILTER (WHERE archived_at IS NULL AND is_available) AS available,
            count(*) FILTER (WHERE archived_at IS NULL AND NOT is_available) AS unavailable,
            (SELECT count(*) FROM categories WHERE is_active AND archived_at IS NULL) AS categories
       FROM products`,
    [],
    db,
  );
  const row = result.rows[0]!;
  return {
    total: Number(row.total),
    available: Number(row.available),
    unavailable: Number(row.unavailable),
    categories: Number(row.categories),
  };
}

// ---------- Productos: escritura (siempre dentro de una transacción del servicio) ----------

export async function lockProduct(id: number, db: Queryable): Promise<ProductLockRow | null> {
  const result = await query<{ id: string; name: string; product_type: ProductType; base_price_cents: string; image_file: string | null; version: number; archived: boolean }>(
    `SELECT id, name, product_type, base_price_cents, image_file, version, archived_at IS NOT NULL AS archived
       FROM products WHERE id = $1 FOR UPDATE`,
    [id],
    db,
  );
  const row = result.rows[0];
  return row
    ? {
        id: Number(row.id),
        name: row.name,
        productType: row.product_type,
        basePriceCents: Number(row.base_price_cents),
        imageFile: row.image_file,
        version: row.version,
        archived: row.archived,
      }
    : null;
}

export interface ProductRowInput {
  categoryId: number;
  productType: ProductType;
  name: string;
  description: string;
  ingredients: string;
  basePriceCents: number;
  isAvailable: boolean;
  isFeatured: boolean;
  isVisibleWhatsapp: boolean;
}

export async function insertProduct(input: ProductRowInput & { imageFile?: string | null }, db: Queryable): Promise<number> {
  const result = await query<{ id: string }>(
    `INSERT INTO products (category_id, product_type, name, description, ingredients, base_price_cents,
                           is_available, is_featured, is_visible_whatsapp, image_file)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [
      input.categoryId,
      input.productType,
      input.name,
      input.description,
      input.ingredients,
      input.basePriceCents,
      input.isAvailable,
      input.isFeatured,
      input.isVisibleWhatsapp,
      input.imageFile ?? null,
    ],
    db,
  );
  return Number(result.rows[0]!.id);
}

export async function updateProductRow(id: number, input: ProductRowInput, db: Queryable): Promise<number> {
  const result = await query<{ version: number }>(
    `UPDATE products
        SET category_id = $2, product_type = $3, name = $4, description = $5, ingredients = $6,
            base_price_cents = $7, is_available = $8, is_featured = $9, is_visible_whatsapp = $10,
            version = version + 1
      WHERE id = $1
      RETURNING version`,
    [
      id,
      input.categoryId,
      input.productType,
      input.name,
      input.description,
      input.ingredients,
      input.basePriceCents,
      input.isAvailable,
      input.isFeatured,
      input.isVisibleWhatsapp,
    ],
    db,
  );
  return result.rows[0]!.version;
}

export async function setProductImageFile(id: number, imageFile: string | null, db: Queryable): Promise<number> {
  const result = await query<{ version: number }>(
    "UPDATE products SET image_file = $2, version = version + 1 WHERE id = $1 RETURNING version",
    [id, imageFile],
    db,
  );
  return result.rows[0]!.version;
}

/** Archiva y suelta la imagen: un producto borrado no se muestra en ningún lado (el historial no usa fotos). */
export async function archiveProductRow(id: number, db: Queryable): Promise<void> {
  await query("UPDATE products SET archived_at = now(), image_file = NULL, version = version + 1 WHERE id = $1", [id], db);
}

export async function countImageReferences(imageFile: string, db: Queryable): Promise<number> {
  const result = await query<{ n: string }>("SELECT count(*) AS n FROM products WHERE image_file = $1", [imageFile], db);
  return Number(result.rows[0]!.n);
}

type OptionTable = "product_variants" | "product_extras";

export async function listOptionRows(table: OptionTable, productId: number, db: Queryable): Promise<PricedOption[]> {
  const result = await query<{ id: string; name: string; price_cents: string; is_available: boolean }>(
    `SELECT id, name, price_cents, is_available FROM ${table} WHERE product_id = $1`,
    [productId],
    db,
  );
  return result.rows.map((r) => ({ id: Number(r.id), name: r.name, priceCents: Number(r.price_cents), isAvailable: r.is_available }));
}

export async function deleteOptionRows(table: OptionTable, productId: number, keepIds: number[], db: Queryable): Promise<void> {
  await query(`DELETE FROM ${table} WHERE product_id = $1 AND NOT (id = ANY($2::bigint[]))`, [productId, keepIds], db);
}

export async function updateOptionRow(table: OptionTable, id: number, input: { name: string; priceCents: number; isAvailable: boolean; sortOrder: number }, db: Queryable): Promise<void> {
  await query(
    `UPDATE ${table} SET name = $2, price_cents = $3, is_available = $4, sort_order = $5 WHERE id = $1`,
    [id, input.name, input.priceCents, input.isAvailable, input.sortOrder],
    db,
  );
}

export async function insertOptionRow(
  table: OptionTable,
  productId: number,
  input: { name: string; priceCents: number; isAvailable: boolean; sortOrder: number },
  db: Queryable,
): Promise<number> {
  const result = await query<{ id: string }>(
    `INSERT INTO ${table} (product_id, name, price_cents, is_available, sort_order) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [productId, input.name, input.priceCents, input.isAvailable, input.sortOrder],
    db,
  );
  return Number(result.rows[0]!.id);
}

/** Datos para validar componentes de un combo. */
export async function findComboCandidates(productIds: number[], db: Queryable) {
  const result = await query<{ id: string; product_type: ProductType; archived: boolean }>(
    "SELECT id, product_type, archived_at IS NOT NULL AS archived FROM products WHERE id = ANY($1::bigint[])",
    [productIds],
    db,
  );
  return new Map(result.rows.map((r) => [Number(r.id), { productType: r.product_type, archived: r.archived }]));
}

export async function variantBelongsTo(variantId: number, productId: number, db: Queryable): Promise<boolean> {
  const result = await query("SELECT 1 FROM product_variants WHERE id = $1 AND product_id = $2", [variantId, productId], db);
  return (result.rowCount ?? 0) > 0;
}

export async function replaceComboItems(
  comboId: number,
  items: { productId: number; variantId: number | null; quantity: number }[],
  db: Queryable,
): Promise<void> {
  await query("DELETE FROM product_combo_items WHERE combo_product_id = $1", [comboId], db);
  for (const [index, item] of items.entries()) {
    await query(
      `INSERT INTO product_combo_items (combo_product_id, item_product_id, item_variant_id, quantity, sort_order)
       VALUES ($1, $2, $3, $4, $5)`,
      [comboId, item.productId, item.variantId, item.quantity, index],
      db,
    );
  }
}

/** Combos vigentes que incluyen este producto (impide archivarlo o convertirlo en combo). */
export async function findCombosUsing(productId: number, db: Queryable): Promise<string[]> {
  const result = await query<{ name: string }>(
    `SELECT DISTINCT c.name FROM product_combo_items i JOIN products c ON c.id = i.combo_product_id
      WHERE i.item_product_id = $1 AND c.archived_at IS NULL ORDER BY c.name`,
    [productId],
    db,
  );
  return result.rows.map((r) => r.name);
}

export async function insertPriceChange(
  input: {
    productId: number;
    entityType: "PRODUCT" | "VARIANT" | "EXTRA";
    entityId: number;
    label: string;
    oldPriceCents: number | null;
    newPriceCents: number | null;
    changedBy: number | null;
  },
  db: Queryable,
): Promise<void> {
  await query(
    `INSERT INTO price_history (product_id, entity_type, entity_id, label, old_price_cents, new_price_cents, changed_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [input.productId, input.entityType, input.entityId, input.label.slice(0, 150), input.oldPriceCents, input.newPriceCents, input.changedBy],
    db,
  );
}

export async function nameTakenInCategory(categoryId: number, name: string, exceptId: number | null, db: Queryable): Promise<boolean> {
  const result = await query(
    `SELECT 1 FROM products WHERE category_id = $1 AND lower(name) = lower($2) AND archived_at IS NULL
        AND ($3::bigint IS NULL OR id <> $3)`,
    [categoryId, name, exceptId],
    db,
  );
  return (result.rowCount ?? 0) > 0;
}
