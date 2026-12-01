import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import { parseCategoryInput, parseProductInput, slugify } from "@/lib/validation/catalog";

function fieldsOf(fn: () => unknown): Record<string, string> {
  try {
    fn();
  } catch (error) {
    return ((error as AppError).details?.fields ?? {}) as Record<string, string>;
  }
  throw new Error("se esperaba un error de validación");
}

const valid = { categoryId: 1, name: "Pizza Muzzarella", basePriceCents: 850000 };

describe("validación de productos", () => {
  it("acepta un producto mínimo y completa valores por defecto", () => {
    expect(parseProductInput(valid)).toMatchObject({
      productType: "SIMPLE",
      description: "",
      isAvailable: true,
      isFeatured: false,
      isVisibleWhatsapp: true,
      variants: [],
      extras: [],
      comboItems: [],
      version: null,
    });
  });

  it("exige importes enteros en centavos (nunca decimales)", () => {
    expect(fieldsOf(() => parseProductInput({ ...valid, basePriceCents: 8500.5 }))).toHaveProperty("basePriceCents");
    expect(fieldsOf(() => parseProductInput({ ...valid, basePriceCents: -1 }))).toHaveProperty("basePriceCents");
    expect(fieldsOf(() => parseProductInput({ ...valid, basePriceCents: "8500" }))).toHaveProperty("basePriceCents");
    expect(fieldsOf(() => parseProductInput({ ...valid, basePriceCents: 100000001 }))).toHaveProperty("basePriceCents");
  });

  it("valida variantes con errores por fila y nombres repetidos", () => {
    const fields = fieldsOf(() =>
      parseProductInput({
        ...valid,
        variants: [
          { name: "Grande", priceCents: 1100000 },
          { name: "grande", priceCents: 1200000 },
          { name: "", priceCents: 1.5 },
        ],
      }),
    );
    expect(fields).toHaveProperty(["variants.1.name"]);
    expect(fields).toHaveProperty(["variants.2.name"]);
    expect(fields).toHaveProperty(["variants.2.priceCents"]);
  });

  it("un combo necesita productos y uno simple no puede tenerlos", () => {
    expect(fieldsOf(() => parseProductInput({ ...valid, productType: "COMBO" }))).toHaveProperty("comboItems");
    expect(fieldsOf(() => parseProductInput({ ...valid, comboItems: [{ productId: 2, quantity: 1 }] }))).toHaveProperty("comboItems");
    const combo = parseProductInput({ ...valid, productType: "COMBO", comboItems: [{ productId: 2, quantity: 2 }] });
    expect(combo.comboItems).toEqual([{ productId: 2, variantId: null, quantity: 2 }]);
    expect(fieldsOf(() => parseProductInput({ ...valid, productType: "COMBO", comboItems: [{ productId: 2, quantity: 0 }] }))).toHaveProperty(["comboItems.0.quantity"]);
  });

  it("rechaza tipos y largos inválidos", () => {
    expect(fieldsOf(() => parseProductInput({ ...valid, productType: "OTRO" }))).toHaveProperty("productType");
    expect(fieldsOf(() => parseProductInput({ ...valid, name: "x".repeat(81) }))).toHaveProperty("name");
    expect(fieldsOf(() => parseProductInput({ ...valid, categoryId: "1" }))).toHaveProperty("categoryId");
  });
});

describe("categorías", () => {
  it("valida el nombre", () => {
    expect(parseCategoryInput({ name: " Postres " })).toEqual({ name: "Postres", isActive: true, sortOrder: 0 });
    expect(fieldsOf(() => parseCategoryInput({ name: "" }))).toHaveProperty("name");
  });

  it("genera slugs sin acentos ni símbolos", () => {
    expect(slugify("Minutas & Más")).toBe("minutas-mas");
    expect(slugify("  Empanadas  ")).toBe("empanadas");
    expect(slugify("¡¡!!")).toBe("categoria");
  });
});
