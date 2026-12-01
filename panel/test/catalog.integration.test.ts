import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { getPool } from "@/lib/db/pool";
import { getRedis } from "@/lib/redis/client";
import { listCategories, listProducts } from "@/lib/repositories/catalog";
import {
  archiveCategory,
  archiveProduct,
  createCategory,
  createProduct,
  duplicateProduct,
  getProduct,
  updateCategory,
  updateProduct,
} from "@/lib/services/catalog";
import type { ProductInput } from "@/lib/validation/catalog";
import { closeTestDb, createTestUser, INTEGRATION_ENABLED, testDb } from "./helpers";

const unique = () => randomBytes(3).toString("hex");

async function pizzasCategoryId(): Promise<number> {
  const result = await testDb().query<{ id: string }>("SELECT id FROM categories WHERE slug = 'pizzas'");
  return Number(result.rows[0]!.id);
}

function product(overrides: Partial<ProductInput> & { categoryId: number }): ProductInput {
  return {
    productType: "SIMPLE",
    name: `Pizza ${unique()}`,
    description: "",
    ingredients: "",
    basePriceCents: 850000,
    isAvailable: true,
    isFeatured: false,
    isVisibleWhatsapp: true,
    variants: [],
    extras: [],
    comboItems: [],
    ...overrides,
  };
}

async function expectError(promise: Promise<unknown>, match: Record<string, unknown>) {
  await expect(promise).rejects.toMatchObject(match);
}

describe.skipIf(!INTEGRATION_ENABLED)("catálogo (integración)", () => {
  afterAll(async () => {
    await closeTestDb();
    await getPool().end();
    getRedis().disconnect();
  });

  it("crea un producto con variantes y extras, y registra el precio inicial", async () => {
    const admin = await createTestUser("ADMIN");
    const categoryId = await pizzasCategoryId();
    const id = await createProduct(
      product({
        categoryId,
        variants: [
          { id: null, name: "Mediana", priceCents: 850000, isAvailable: true },
          { id: null, name: "Grande", priceCents: 1100000, isAvailable: true },
        ],
        extras: [{ id: null, name: "Aceitunas", priceCents: 50000, isAvailable: true }],
      }),
      admin.id,
    );
    const detail = await getProduct(id);
    expect(detail.variants.map((v) => [v.name, v.priceCents])).toEqual([["Mediana", 850000], ["Grande", 1100000]]);
    expect(detail.extras).toHaveLength(1);
    expect(detail.fromPriceCents).toBe(850000);
    expect(detail.version).toBe(1);
    // Alta del producto + 2 variantes + 1 extra, todas con precio anterior nulo.
    expect(detail.priceHistory).toHaveLength(4);
    expect(detail.priceHistory.every((change) => change.oldPriceCents === null && change.changedByName === "Prueba ADMIN")).toBe(true);
  });

  it("al editar audita solo los precios que cambian y controla la versión (409)", async () => {
    const admin = await createTestUser("ADMIN");
    const categoryId = await pizzasCategoryId();
    const id = await createProduct(product({ categoryId, variants: [{ id: null, name: "Grande", priceCents: 1100000, isAvailable: true }] }), admin.id);
    const before = await getProduct(id);
    const grande = before.variants[0]!;

    const edited = product({
      categoryId,
      name: before.name,
      basePriceCents: 900000,
      variants: [
        { id: grande.id, name: "Grande", priceCents: 1200000, isAvailable: true },
        { id: null, name: "Porción", priceCents: 150000, isAvailable: true },
      ],
    });
    const version = await updateProduct(id, edited, before.version, admin.id);
    expect(version).toBe(2);

    const after = await getProduct(id);
    const newChanges = after.priceHistory.filter((change) => !before.priceHistory.some((old) => old.id === change.id));
    expect(newChanges.map((c) => [c.entityType, c.oldPriceCents, c.newPriceCents]).sort()).toEqual(
      [
        ["PRODUCT", 850000, 900000],
        ["VARIANT", 1100000, 1200000],
        ["VARIANT", null, 150000],
      ].sort(),
    );

    // Segunda tablet con la versión vieja → conflicto, sin pisar datos.
    await expectError(updateProduct(id, { ...edited, basePriceCents: 1 }, before.version, admin.id), { code: "VERSION_CONFLICT", status: 409 });
    expect((await getProduct(id)).basePriceCents).toBe(900000);
    // Sin versión también es conflicto.
    await expectError(updateProduct(id, edited, null, admin.id), { code: "VERSION_CONFLICT" });
  });

  it("quitar una variante la borra y no se puede editar una variante de otro producto", async () => {
    const admin = await createTestUser("ADMIN");
    const categoryId = await pizzasCategoryId();
    const a = await createProduct(product({ categoryId, variants: [{ id: null, name: "Grande", priceCents: 100, isAvailable: true }] }), admin.id);
    const b = await createProduct(product({ categoryId, variants: [{ id: null, name: "Chica", priceCents: 100, isAvailable: true }] }), admin.id);
    const detailA = await getProduct(a);
    const foreignVariant = (await getProduct(b)).variants[0]!;

    await expectError(
      updateProduct(a, product({ categoryId, name: detailA.name, variants: [{ id: foreignVariant.id, name: "X", priceCents: 1, isAvailable: true }] }), detailA.version, admin.id),
      { code: "VALIDATION_ERROR" },
    );
    await updateProduct(a, product({ categoryId, name: detailA.name, variants: [] }), detailA.version, admin.id);
    expect((await getProduct(a)).variants).toEqual([]);
  });

  it("nombres únicos por categoría (sin distinguir mayúsculas)", async () => {
    const admin = await createTestUser("ADMIN");
    const categoryId = await pizzasCategoryId();
    const name = `Napolitana ${unique()}`;
    await createProduct(product({ categoryId, name }), admin.id);
    await expectError(createProduct(product({ categoryId, name: name.toUpperCase() }), admin.id), { code: "DUPLICATE", status: 409 });
  });

  it("combos: solo productos simples, disponibilidad efectiva y bloqueo al archivar componentes", async () => {
    const admin = await createTestUser("ADMIN");
    const categoryId = await pizzasCategoryId();
    const bebida = await createProduct(product({ categoryId, name: `Coca ${unique()}` }), admin.id);
    const pizza = await createProduct(product({ categoryId, variants: [{ id: null, name: "Grande", priceCents: 1100000, isAvailable: true }] }), admin.id);
    const grandeId = (await getProduct(pizza)).variants[0]!.id;

    const combo = await createProduct(
      product({ categoryId, productType: "COMBO", name: `Promo ${unique()}`, basePriceCents: 1300000, comboItems: [
        { productId: pizza, variantId: grandeId, quantity: 1 },
        { productId: bebida, variantId: null, quantity: 2 },
      ] }),
      admin.id,
    );
    expect((await getProduct(combo)).comboItems.map((i) => [i.productId, i.variantId, i.quantity])).toEqual([
      [pizza, grandeId, 1],
      [bebida, null, 2],
    ]);

    // Un combo no puede incluir otro combo ni una variante ajena.
    await expectError(createProduct(product({ categoryId, productType: "COMBO", comboItems: [{ productId: combo, variantId: null, quantity: 1 }] }), admin.id), { code: "VALIDATION_ERROR" });
    await expectError(createProduct(product({ categoryId, productType: "COMBO", comboItems: [{ productId: bebida, variantId: grandeId, quantity: 1 }] }), admin.id), { code: "VALIDATION_ERROR" });

    // Si un componente se queda sin stock, el combo deja de estar disponible.
    const bebidaDetail = await getProduct(bebida);
    await updateProduct(bebida, product({ categoryId, name: bebidaDetail.name, isAvailable: false }), bebidaDetail.version, admin.id);
    expect((await listProducts()).find((p) => p.id === combo)?.isEffectivelyAvailable).toBe(false);

    // No se puede archivar un componente de un combo vigente.
    await expectError(archiveProduct(bebida, null, admin.id), { code: "IN_USE", status: 409 });
    await archiveProduct(combo, null, admin.id);
    await archiveProduct(bebida, null, admin.id);
    expect((await listProducts()).some((p) => p.id === bebida || p.id === combo)).toBe(false);
  });

  it("duplicar crea una copia no disponible con nombre libre", async () => {
    const admin = await createTestUser("ADMIN");
    const categoryId = await pizzasCategoryId();
    const name = `Fugazzeta ${unique()}`;
    const id = await createProduct(product({ categoryId, name, extras: [{ id: null, name: "Jamón", priceCents: 80000, isAvailable: true }] }), admin.id);
    const copy1 = await getProduct(await duplicateProduct(id, admin.id));
    const copy2 = await getProduct(await duplicateProduct(id, admin.id));
    expect(copy1.name).toBe(`${name} (copia)`);
    expect(copy2.name).toBe(`${name} (copia 2)`);
    expect(copy1.isAvailable).toBe(false);
    expect(copy1.extras.map((e) => e.name)).toEqual(["Jamón"]);
  });

  it("categorías: alta, renombre y duplicados", async () => {
    const admin = await createTestUser("ADMIN");
    const name = `Postres ${unique()}`;
    const id = await createCategory({ name, isActive: true, sortOrder: 9 }, admin.id);
    await expectError(createCategory({ name: name.toLowerCase(), isActive: true, sortOrder: 0 }, admin.id), { code: "DUPLICATE" });
    await updateCategory(id, { name: `${name} caseros`, isActive: false, sortOrder: 9 }, admin.id);
    const row = await testDb().query("SELECT slug, is_active FROM categories WHERE id = $1", [id]);
    expect(row.rows[0]).toMatchObject({ is_active: false });
    expect(row.rows[0].slug).toMatch(/^postres-[a-f0-9]+-caseros$/);
    await expectError(updateCategory(999999, { name: "X", isActive: true, sortOrder: 0 }, admin.id), { code: "NOT_FOUND" });
  });

  it("borrar categoría: vacía se borra; con productos exige destino y los mueve; el nombre queda libre", async () => {
    const admin = await createTestUser("ADMIN");
    const name = `Sanguches ${unique()}`;
    const empty = await createCategory({ name, isActive: true, sortOrder: 9 }, admin.id);
    expect(await archiveCategory(empty, null, admin.id)).toEqual({ movedProducts: 0 });
    expect((await listCategories()).some((c) => c.id === empty)).toBe(false);
    await expectError(archiveCategory(empty, null, admin.id), { code: "NOT_FOUND" });
    await expectError(updateCategory(empty, { name, isActive: true, sortOrder: 9 }, admin.id), { code: "NOT_FOUND" });
    // El nombre de una categoría borrada se puede volver a usar.
    const again = await createCategory({ name, isActive: true, sortOrder: 9 }, admin.id);

    const from = await createCategory({ name: `Hamburguesas ${unique()}`, isActive: true, sortOrder: 9 }, admin.id);
    const productId = await createProduct(product({ categoryId: from }), admin.id);
    const archivedId = await createProduct(product({ categoryId: from }), admin.id);
    await archiveProduct(archivedId, null, admin.id);
    const before = await getProduct(productId);
    await expectError(archiveCategory(from, null, admin.id), { code: "CATEGORY_NOT_EMPTY", status: 409, details: { productCount: 1 } });
    await expectError(archiveCategory(from, from, admin.id), { code: "VALIDATION_ERROR" });
    await expectError(archiveCategory(from, empty, admin.id), { code: "VALIDATION_ERROR" }); // destino borrado
    // No se pueden crear productos en una categoría borrada.
    await expectError(createProduct(product({ categoryId: empty }), admin.id), { code: "VALIDATION_ERROR" });

    expect(await archiveCategory(from, again, admin.id)).toEqual({ movedProducts: 1 });
    const after = await getProduct(productId);
    expect(after).toMatchObject({ categoryId: again, version: before.version + 1 });
    // El archivado queda en la categoría borrada (los reportes siguen viendo su nombre).
    const archivedRow = await testDb().query("SELECT category_id FROM products WHERE id = $1", [archivedId]);
    expect(Number(archivedRow.rows[0].category_id)).toBe(from);
    const audit = await testDb().query("SELECT after_data FROM audit_log WHERE action = 'category.archive' AND entity_id = $1", [String(from)]);
    expect(audit.rows[0].after_data).toMatchObject({ moveToCategoryId: again, movedProductIds: [productId] });
  });

  it("borrar categoría: si el destino ya tiene un producto con el mismo nombre, no mueve nada", async () => {
    const admin = await createTestUser("ADMIN");
    const a = await createCategory({ name: `A ${unique()}`, isActive: true, sortOrder: 9 }, admin.id);
    const b = await createCategory({ name: `B ${unique()}`, isActive: true, sortOrder: 9 }, admin.id);
    const name = `Combo ${unique()}`;
    const inA = await createProduct(product({ categoryId: a, name }), admin.id);
    await createProduct(product({ categoryId: b, name: name.toUpperCase() }), admin.id);
    await expectError(archiveCategory(a, b, admin.id), { code: "DUPLICATE", status: 409 });
    expect((await getProduct(inA)).categoryId).toBe(a);
    expect((await listCategories()).some((c) => c.id === a)).toBe(true);
  });

  it("el historial de precios es solo de agregado para la aplicación", async () => {
    await expect(testDb().query("UPDATE price_history SET new_price_cents = 1")).rejects.toMatchObject({ code: "42501" });
    await expect(testDb().query("DELETE FROM price_history")).rejects.toMatchObject({ code: "42501" });
  });
});
