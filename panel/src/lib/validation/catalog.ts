import { FieldValidator } from "@/lib/validation/fields";

export type ProductType = "SIMPLE" | "COMBO";

export interface PricedOptionInput {
  /** Presente al editar una variante/extra existente; ausente si es nueva. */
  id: number | null;
  name: string;
  priceCents: number;
  isAvailable: boolean;
}

export interface ComboItemInput {
  productId: number;
  variantId: number | null;
  quantity: number;
}

export interface ProductInput {
  categoryId: number;
  productType: ProductType;
  name: string;
  description: string;
  ingredients: string;
  basePriceCents: number;
  isAvailable: boolean;
  isFeatured: boolean;
  isVisibleWhatsapp: boolean;
  variants: PricedOptionInput[];
  extras: PricedOptionInput[];
  comboItems: ComboItemInput[];
}

const MAX_OPTIONS = 20;

function parseOptions(v: FieldValidator, field: "variants" | "extras", label: string): PricedOptionInput[] {
  const seen = new Set<string>();
  return v.array(field, { max: MAX_OPTIONS, label }).map((raw, index) => {
    const item = v.nested(`${field}.${index}`, raw);
    const option = {
      id: item.id("id", "Identificador", { optional: true }),
      name: item.string("name", { label: "El nombre", max: 60 }),
      priceCents: item.cents("priceCents", "El precio"),
      isAvailable: item.boolean("isAvailable", true),
    };
    const key = option.name.toLowerCase();
    if (key && seen.has(key)) item.fail("name", "Nombre repetido.");
    seen.add(key);
    return option;
  });
}

/** Valida el cuerpo de creación/edición de un producto. El precio siempre llega en centavos enteros. */
export function parseProductInput(body: unknown): ProductInput & { version: number | null } {
  const v = FieldValidator.from(body);
  const productType = v.raw("productType") ?? "SIMPLE";
  if (productType !== "SIMPLE" && productType !== "COMBO") v.fail("productType", "Tipo de producto inválido.");

  const input = {
    categoryId: v.id("categoryId", "La categoría") ?? 0,
    productType: productType as ProductType,
    name: v.string("name", { label: "El nombre", max: 80 }),
    description: v.string("description", { label: "La descripción", max: 500, optional: true }),
    ingredients: v.string("ingredients", { label: "Los ingredientes", max: 500, optional: true }),
    basePriceCents: v.cents("basePriceCents", "El precio base"),
    isAvailable: v.boolean("isAvailable", true),
    isFeatured: v.boolean("isFeatured", false),
    isVisibleWhatsapp: v.boolean("isVisibleWhatsapp", true),
    variants: parseOptions(v, "variants", "Variantes"),
    extras: parseOptions(v, "extras", "Extras"),
    comboItems: [] as ComboItemInput[],
    version: v.id("version", "La versión", { optional: true }),
  };

  const rawItems = v.array("comboItems", { max: MAX_OPTIONS, label: "Productos del combo" });
  if (input.productType === "COMBO") {
    input.comboItems = rawItems.map((raw, index) => {
      const item = v.nested(`comboItems.${index}`, raw);
      return {
        productId: item.id("productId", "El producto") ?? 0,
        variantId: item.id("variantId", "La variante", { optional: true }),
        quantity: item.integer("quantity", "La cantidad", { min: 1, max: 99 }),
      };
    });
    if (input.comboItems.length === 0) v.fail("comboItems", "Un combo debe incluir al menos un producto.");
  } else if (rawItems.length > 0) {
    v.fail("comboItems", "Solo los combos pueden incluir otros productos.");
  }

  v.done();
  return input;
}

export interface CategoryInput {
  name: string;
  isActive: boolean;
  sortOrder: number;
}

export function parseCategoryInput(body: unknown): CategoryInput {
  const v = FieldValidator.from(body);
  const input = {
    name: v.string("name", { label: "El nombre", max: 60 }),
    isActive: v.boolean("isActive", true),
    sortOrder: v.integer("sortOrder", "El orden", { min: 0, max: 999, fallback: 0 }),
  };
  v.done();
  return input;
}

/** "Minutas & Más" → "minutas-mas". */
export function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "categoria";
}
