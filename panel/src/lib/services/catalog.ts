import "server-only";
import type pg from "pg";
import { withTransaction } from "@/lib/db/pool";
import { AppError, Errors, isUniqueViolation } from "@/lib/errors";
import { insertAudit } from "@/lib/repositories/audit";
import {
  archiveCategoryRow,
  archiveProductRow,
  categoryExists,
  countImageReferences,
  deleteOptionRows,
  findComboCandidates,
  findCombosUsing,
  findProductDetail,
  insertCategory,
  insertOptionRow,
  insertPriceChange,
  insertProduct,
  listActiveProductsInCategory,
  listOptionRows,
  lockCategory,
  lockProduct,
  moveActiveProducts,
  nameTakenInCategory,
  productNamesTakenIn,
  replaceComboItems,
  setProductImageFile,
  updateCategoryRow,
  updateOptionRow,
  updateProductRow,
  variantBelongsTo,
  type ProductDetail,
} from "@/lib/repositories/catalog";
import { deleteProductImageFile } from "@/lib/uploads";
import { slugify, type CategoryInput, type PricedOptionInput, type ProductInput } from "@/lib/validation/catalog";

// ---------- Categorías ----------

function categoryDuplicate(error: unknown): never {
  if (isUniqueViolation(error)) throw Errors.duplicate("Ya existe una categoría con ese nombre.", "name");
  throw error;
}

export async function createCategory(input: CategoryInput, actorId: number): Promise<number> {
  try {
    return await withTransaction(async (client) => {
      const id = await insertCategory({ ...input, slug: slugify(input.name) }, client);
      await insertAudit({ actorUserId: actorId, action: "category.create", entityType: "category", entityId: id, after: input }, client);
      return id;
    });
  } catch (error) {
    categoryDuplicate(error);
  }
}

export async function updateCategory(id: number, input: CategoryInput, actorId: number): Promise<void> {
  try {
    await withTransaction(async (client) => {
      const updated = await updateCategoryRow(id, { ...input, slug: slugify(input.name) }, client);
      if (!updated) throw Errors.notFound("La categoría no existe.");
      await insertAudit({ actorUserId: actorId, action: "category.update", entityType: "category", entityId: id, after: input }, client);
    });
  } catch (error) {
    categoryDuplicate(error);
  }
}

/**
 * Borra una categoría (baja lógica). Si tiene productos vigentes, primero los pasa a `moveToCategoryId`
 * (obligatoria en ese caso); todo en una transacción.
 */
export async function archiveCategory(id: number, moveToCategoryId: number | null, actorId: number): Promise<{ movedProducts: number }> {
  return withTransaction(async (client) => {
    const category = await lockCategory(id, client);
    if (!category) throw Errors.notFound("La categoría no existe.");
    const products = await listActiveProductsInCategory(id, client);
    let movedProducts = 0;
    if (products.length > 0) {
      if (moveToCategoryId === null) {
        throw new AppError("CATEGORY_NOT_EMPTY", 409, `La categoría tiene ${products.length} producto(s). Elegí a qué categoría pasarlos.`, {
          productCount: products.length,
        });
      }
      if (moveToCategoryId === id) throw Errors.validation({ moveToCategoryId: "Elegí otra categoría." });
      if (!(await lockCategory(moveToCategoryId, client))) throw Errors.validation({ moveToCategoryId: "La categoría elegida no existe." });
      const taken = await productNamesTakenIn(moveToCategoryId, products.map((product) => product.name), client);
      if (taken.length > 0) {
        throw Errors.duplicate(`En la categoría elegida ya hay un producto llamado ${taken.join(", ")}. Cambiale el nombre antes de borrar.`);
      }
      movedProducts = await moveActiveProducts(id, moveToCategoryId, client);
    }
    await archiveCategoryRow(id, client);
    await insertAudit(
      {
        actorUserId: actorId,
        action: "category.archive",
        entityType: "category",
        entityId: id,
        before: { name: category.name },
        after: { moveToCategoryId, movedProductIds: products.map((product) => product.id) },
      },
      client,
    );
    return { movedProducts };
  });
}

// ---------- Productos ----------

async function assertCategory(categoryId: number, client: pg.PoolClient) {
  if (!(await categoryExists(categoryId, client))) throw Errors.validation({ categoryId: "La categoría no existe." });
}

async function assertUniqueName(input: ProductInput, exceptId: number | null, client: pg.PoolClient) {
  if (await nameTakenInCategory(input.categoryId, input.name, exceptId, client)) {
    throw Errors.duplicate("Ya existe un producto con ese nombre en la categoría.", "name");
  }
}

/** Un combo solo puede incluir productos simples vigentes, y la variante debe ser del producto. */
async function assertComboItems(comboId: number | null, input: ProductInput, client: pg.PoolClient) {
  if (input.productType !== "COMBO") return;
  const candidates = await findComboCandidates(input.comboItems.map((item) => item.productId), client);
  const fields: Record<string, string> = {};
  for (const [index, item] of input.comboItems.entries()) {
    const candidate = candidates.get(item.productId);
    if (!candidate || candidate.archived) fields[`comboItems.${index}.productId`] = "El producto no existe.";
    else if (candidate.productType === "COMBO" || item.productId === comboId) fields[`comboItems.${index}.productId`] = "Un combo no puede incluir otro combo.";
    else if (item.variantId && !(await variantBelongsTo(item.variantId, item.productId, client))) {
      fields[`comboItems.${index}.variantId`] = "La variante no corresponde al producto.";
    }
  }
  if (Object.keys(fields).length > 0) throw Errors.validation(fields);
}

/**
 * Sincroniza variantes o extras: actualiza las existentes (por id), crea las nuevas y borra las que
 * ya no vienen. Todo cambio de precio queda en price_history.
 */
async function syncOptions(
  table: "product_variants" | "product_extras",
  entityType: "VARIANT" | "EXTRA",
  productId: number,
  productName: string,
  options: PricedOptionInput[],
  actorId: number,
  client: pg.PoolClient,
) {
  const current = new Map((await listOptionRows(table, productId, client)).map((option) => [option.id, option]));
  const fieldName = table === "product_variants" ? "variants" : "extras";
  for (const [index, option] of options.entries()) {
    if (option.id !== null && !current.has(option.id)) {
      throw Errors.validation({ [`${fieldName}.${index}.id`]: "El elemento no pertenece a este producto." });
    }
  }
  // Primero se borran las que ya no están, para liberar nombres reutilizados.
  await deleteOptionRows(table, productId, options.flatMap((option) => (option.id === null ? [] : [option.id])), client);

  for (const [index, option] of options.entries()) {
    const row = { name: option.name, priceCents: option.priceCents, isAvailable: option.isAvailable, sortOrder: index };
    const label = `${productName} — ${option.name}`;
    if (option.id === null) {
      const id = await insertOptionRow(table, productId, row, client);
      await insertPriceChange({ productId, entityType, entityId: id, label, oldPriceCents: null, newPriceCents: option.priceCents, changedBy: actorId }, client);
    } else {
      const previous = current.get(option.id)!;
      await updateOptionRow(table, option.id, row, client);
      if (previous.priceCents !== option.priceCents) {
        await insertPriceChange(
          { productId, entityType, entityId: option.id, label, oldPriceCents: previous.priceCents, newPriceCents: option.priceCents, changedBy: actorId },
          client,
        );
      }
    }
  }
}

function translateUnique(error: unknown): never {
  if (isUniqueViolation(error, "products_category_name_key")) throw Errors.duplicate("Ya existe un producto con ese nombre en la categoría.", "name");
  if (isUniqueViolation(error, "product_variants_name_key")) throw Errors.validation({ variants: "Hay variantes con nombre repetido." });
  if (isUniqueViolation(error, "product_extras_name_key")) throw Errors.validation({ extras: "Hay extras con nombre repetido." });
  throw error;
}

export async function createProduct(input: ProductInput, actorId: number): Promise<number> {
  try {
    return await withTransaction(async (client) => {
      await assertCategory(input.categoryId, client);
      await assertUniqueName(input, null, client);
      await assertComboItems(null, input, client);

      const id = await insertProduct(input, client);
      await insertPriceChange(
        { productId: id, entityType: "PRODUCT", entityId: id, label: input.name, oldPriceCents: null, newPriceCents: input.basePriceCents, changedBy: actorId },
        client,
      );
      await syncOptions("product_variants", "VARIANT", id, input.name, input.variants, actorId, client);
      await syncOptions("product_extras", "EXTRA", id, input.name, input.extras, actorId, client);
      if (input.productType === "COMBO") await replaceComboItems(id, input.comboItems, client);
      await insertAudit(
        { actorUserId: actorId, action: "product.create", entityType: "product", entityId: id, after: { name: input.name, basePriceCents: input.basePriceCents } },
        client,
      );
      return id;
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    translateUnique(error);
  }
}

/** Edición completa con control de concurrencia: si `version` no coincide → 409. */
export async function updateProduct(id: number, input: ProductInput, version: number | null, actorId: number): Promise<number> {
  try {
    return await withTransaction(async (client) => {
      const current = await lockProduct(id, client);
      if (!current || current.archived) throw Errors.notFound("El producto no existe.");
      if (version === null || version !== current.version) throw Errors.versionConflict(current.version);

      await assertCategory(input.categoryId, client);
      await assertUniqueName(input, id, client);
      if (input.productType === "COMBO" && current.productType !== "COMBO") {
        const usedBy = await findCombosUsing(id, client);
        if (usedBy.length > 0) {
          throw Errors.validation({ productType: `No puede ser combo: forma parte de ${usedBy.join(", ")}.` });
        }
      }
      await assertComboItems(id, input, client);

      const newVersion = await updateProductRow(id, input, client);
      if (current.basePriceCents !== input.basePriceCents) {
        await insertPriceChange(
          { productId: id, entityType: "PRODUCT", entityId: id, label: input.name, oldPriceCents: current.basePriceCents, newPriceCents: input.basePriceCents, changedBy: actorId },
          client,
        );
      }
      await syncOptions("product_variants", "VARIANT", id, input.name, input.variants, actorId, client);
      await syncOptions("product_extras", "EXTRA", id, input.name, input.extras, actorId, client);
      await replaceComboItems(id, input.productType === "COMBO" ? input.comboItems : [], client);
      await insertAudit(
        {
          actorUserId: actorId,
          action: "product.update",
          entityType: "product",
          entityId: id,
          before: { name: current.name, basePriceCents: current.basePriceCents, version: current.version },
          after: { name: input.name, basePriceCents: input.basePriceCents, version: newVersion },
        },
        client,
      );
      return newVersion;
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    translateUnique(error);
  }
}

/** Copia un producto (no disponible hasta revisarlo) con un nombre libre: "X (copia)", "X (copia 2)"… */
export async function duplicateProduct(id: number, actorId: number): Promise<number> {
  const source = await findProductDetail(id);
  if (!source) throw Errors.notFound("El producto no existe.");

  return withTransaction(async (client) => {
    let name = `${source.name} (copia)`.slice(0, 80);
    for (let n = 2; await nameTakenInCategory(source.categoryId, name, null, client); n++) {
      name = `${source.name} (copia ${n})`.slice(0, 80);
    }
    const input: ProductInput = {
      categoryId: source.categoryId,
      productType: source.productType,
      name,
      description: source.description,
      ingredients: source.ingredients,
      basePriceCents: source.basePriceCents,
      isAvailable: false,
      isFeatured: false,
      isVisibleWhatsapp: source.isVisibleWhatsapp,
      variants: source.variants.map((v) => ({ id: null, name: v.name, priceCents: v.priceCents, isAvailable: v.isAvailable })),
      extras: source.extras.map((e) => ({ id: null, name: e.name, priceCents: e.priceCents, isAvailable: e.isAvailable })),
      comboItems: source.comboItems.map((i) => ({ productId: i.productId, variantId: i.variantId, quantity: i.quantity })),
    };
    const newId = await insertProduct({ ...input, imageFile: source.imageFile }, client);
    await insertPriceChange(
      { productId: newId, entityType: "PRODUCT", entityId: newId, label: name, oldPriceCents: null, newPriceCents: input.basePriceCents, changedBy: actorId },
      client,
    );
    await syncOptions("product_variants", "VARIANT", newId, name, input.variants, actorId, client);
    await syncOptions("product_extras", "EXTRA", newId, name, input.extras, actorId, client);
    if (input.productType === "COMBO") await replaceComboItems(newId, input.comboItems, client);
    await insertAudit({ actorUserId: actorId, action: "product.duplicate", entityType: "product", entityId: newId, after: { sourceId: id, name } }, client);
    return newId;
  });
}

/** Baja lógica. No se permite si el producto forma parte de un combo vigente. Su imagen se borra. */
export async function archiveProduct(id: number, version: number | null, actorId: number): Promise<void> {
  let orphan: string | null = null;
  await withTransaction(async (client) => {
    const current = await lockProduct(id, client);
    if (!current || current.archived) throw Errors.notFound("El producto no existe.");
    if (version !== null && version !== current.version) throw Errors.versionConflict(current.version);
    const usedBy = await findCombosUsing(id, client);
    if (usedBy.length > 0) {
      throw new AppError("IN_USE", 409, `No se puede eliminar: forma parte de ${usedBy.join(", ")}. Quitalo primero del combo.`);
    }
    await archiveProductRow(id, client);
    if (current.imageFile && (await countImageReferences(current.imageFile, client)) === 0) orphan = current.imageFile;
    await insertAudit({ actorUserId: actorId, action: "product.archive", entityType: "product", entityId: id, before: { name: current.name } }, client);
  });
  // El archivo se borra recién después del commit: si la transacción falla, la imagen sigue en su lugar.
  if (orphan) await deleteProductImageFile(orphan).catch(() => undefined);
}

/** Asigna (o quita, con null) la imagen. Devuelve la nueva versión. El archivo viejo se borra si nadie más lo usa. */
export async function setProductImage(id: number, imageFile: string | null, actorId: number): Promise<number> {
  let orphan: string | null = null;
  const version = await withTransaction(async (client) => {
    const current = await lockProduct(id, client);
    if (!current || current.archived) throw Errors.notFound("El producto no existe.");
    const newVersion = await setProductImageFile(id, imageFile, client);
    if (current.imageFile && current.imageFile !== imageFile && (await countImageReferences(current.imageFile, client)) === 0) {
      orphan = current.imageFile;
    }
    await insertAudit(
      { actorUserId: actorId, action: imageFile ? "product.image_set" : "product.image_remove", entityType: "product", entityId: id },
      client,
    );
    return newVersion;
  });
  if (orphan) await deleteProductImageFile(orphan).catch(() => undefined);
  return version;
}

export async function getProduct(id: number): Promise<ProductDetail> {
  const product = await findProductDetail(id);
  if (!product) throw Errors.notFound("El producto no existe.");
  return product;
}
