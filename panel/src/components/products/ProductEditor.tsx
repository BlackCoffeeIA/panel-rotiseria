"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { MoneyInput, SelectField, TextAreaField, TextField, Toggle, inputClass } from "@/components/ui/forms";
import { Icon } from "@/components/ui/Icon";
import { Drawer } from "@/components/ui/overlays";
import { apiFetch } from "@/lib/client/api";
import { formatCents } from "@/lib/format";
import type { Category, PricedOption, ProductDetail, ProductListItem } from "@/lib/repositories/catalog";

interface OptionRow {
  key: string;
  id: number | null;
  name: string;
  priceCents: number | null;
  isAvailable: boolean;
}

interface ComboRow {
  key: string;
  productId: number | null;
  variantId: number | null;
  quantity: number;
}

interface FormState {
  categoryId: number | null;
  productType: "SIMPLE" | "COMBO";
  name: string;
  description: string;
  ingredients: string;
  basePriceCents: number | null;
  isAvailable: boolean;
  isFeatured: boolean;
  isVisibleWhatsapp: boolean;
  variants: OptionRow[];
  extras: OptionRow[];
  comboItems: ComboRow[];
}

let keySeq = 0;
const newKey = () => `k${++keySeq}`;

const toRow = (option: PricedOption): OptionRow => ({ key: newKey(), id: option.id, name: option.name, priceCents: option.priceCents, isAvailable: option.isAvailable });

function emptyForm(categories: Category[]): FormState {
  return {
    categoryId: categories[0]?.id ?? null,
    productType: "SIMPLE",
    name: "",
    description: "",
    ingredients: "",
    basePriceCents: null,
    isAvailable: true,
    isFeatured: false,
    isVisibleWhatsapp: true,
    variants: [],
    extras: [],
    comboItems: [],
  };
}

function formFromDetail(detail: ProductDetail): FormState {
  return {
    categoryId: detail.categoryId,
    productType: detail.productType,
    name: detail.name,
    description: detail.description,
    ingredients: detail.ingredients,
    basePriceCents: detail.basePriceCents,
    isAvailable: detail.isAvailable,
    isFeatured: detail.isFeatured,
    isVisibleWhatsapp: detail.isVisibleWhatsapp,
    variants: detail.variants.map(toRow),
    extras: detail.extras.map(toRow),
    comboItems: detail.comboItems.map((item) => ({ key: newKey(), productId: item.productId, variantId: item.variantId, quantity: item.quantity })),
  };
}

const dateFormat = new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Argentina/Buenos_Aires" });

/** Filas editables de variantes o extras (nombre + precio + disponible). */
function OptionsEditor({
  title,
  rows,
  onChange,
  disabled,
  errors,
  field,
  addLabel,
}: {
  title: string;
  rows: OptionRow[];
  onChange: (rows: OptionRow[]) => void;
  disabled: boolean;
  errors: Record<string, string>;
  field: "variants" | "extras";
  addLabel: string;
}) {
  const update = (key: string, patch: Partial<OptionRow>) => onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">{title}</h3>
        {!disabled && (
          <Button variant="primary" icon="plus" onClick={() => onChange([...rows, { key: newKey(), id: null, name: "", priceCents: null, isAvailable: true }])}>
            {addLabel}
          </Button>
        )}
      </div>
      {errors[field] && <p className="text-xs text-danger">{errors[field]}</p>}
      {rows.length === 0 && <p className="text-sm text-subtle">Sin {title.toLowerCase()}.</p>}
      {rows.map((row, index) => (
        <div key={row.key} className="grid grid-cols-[1fr_8rem_auto_auto] items-start gap-2 rounded-control border border-border bg-surface-2/50 p-2">
          <div>
            <input
              aria-label={`Nombre ${index + 1}`}
              value={row.name}
              disabled={disabled}
              maxLength={60}
              onChange={(event) => update(row.key, { name: event.target.value })}
              placeholder="Nombre"
              className={`${inputClass} ${errors[`${field}.${index}.name`] ? "border-danger" : ""}`}
            />
            {errors[`${field}.${index}.name`] && <p className="mt-1 text-xs text-danger">{errors[`${field}.${index}.name`]}</p>}
          </div>
          <MoneyInput
            ariaLabel={`Precio ${index + 1}`}
            valueCents={row.priceCents}
            disabled={disabled}
            invalid={Boolean(errors[`${field}.${index}.priceCents`])}
            onChange={(cents) => update(row.key, { priceCents: cents })}
          />
          <button
            type="button"
            disabled={disabled}
            onClick={() => update(row.key, { isAvailable: !row.isAvailable })}
            className={`h-11 rounded-control px-2 text-xs font-semibold ${row.isAvailable ? "bg-success/15 text-success" : "bg-surface-3 text-muted"}`}
            aria-pressed={row.isAvailable}
            title="Disponible"
          >
            {row.isAvailable ? "Disp." : "Sin stock"}
          </button>
          {!disabled && (
            <button
              type="button"
              onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
              className="grid size-11 place-items-center rounded-control text-danger hover:bg-danger/10"
              aria-label={`Quitar ${row.name || "fila"}`}
            >
              <Icon name="trash" size={18} />
            </button>
          )}
        </div>
      ))}
    </section>
  );
}

export function ProductEditor({
  productId,
  categories,
  products,
  canWrite,
  onClose,
  onSaved,
  onError,
}: {
  productId: number | null;
  categories: Category[];
  products: ProductListItem[];
  canWrite: boolean;
  onClose: () => void;
  /** `done`: se guardó la edición de un producto existente; el editor se cierra. */
  onSaved: (id: number, message: string, done?: boolean) => void;
  onError: (message: string) => void;
}) {
  const [detail, setDetail] = useState<ProductDetail | null>(null);
  const [form, setForm] = useState<FormState>(() => emptyForm(categories));
  const [loading, setLoading] = useState(productId !== null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [variantCache, setVariantCache] = useState<Record<number, PricedOption[]>>({});
  const fileInput = useRef<HTMLInputElement>(null);
  const readOnly = !canWrite;

  async function load(id: number) {
    setLoading(true);
    const result = await apiFetch<ProductDetail>(`/api/products/${id}`);
    setLoading(false);
    if (!result.ok) return setLoadError(result.error.message);
    setDetail(result.data);
    setForm(formFromDetail(result.data));
    setErrors({});
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial del detalle
    if (productId !== null) void load(productId);
  }, [productId]);

  // Variantes de los productos elegidos en un combo (para poder fijar el tamaño).
  useEffect(() => {
    const missing = form.comboItems.map((item) => item.productId).filter((id): id is number => id !== null && !(id in variantCache));
    for (const id of new Set(missing)) {
      void apiFetch<ProductDetail>(`/api/products/${id}`).then((result) => {
        if (result.ok) setVariantCache((cache) => ({ ...cache, [id]: result.data.variants }));
      });
    }
  }, [form.comboItems, variantCache]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((current) => ({ ...current, [key]: value }));

  function buildBody() {
    const missing: Record<string, string> = {};
    if (form.basePriceCents === null) missing.basePriceCents = "Ingresá un precio válido (ej. 8.500).";
    form.variants.forEach((row, index) => row.priceCents === null && (missing[`variants.${index}.priceCents`] = "Precio inválido."));
    form.extras.forEach((row, index) => row.priceCents === null && (missing[`extras.${index}.priceCents`] = "Precio inválido."));
    form.comboItems.forEach((row, index) => row.productId === null && (missing[`comboItems.${index}.productId`] = "Elegí un producto."));
    if (Object.keys(missing).length > 0) {
      setErrors(missing);
      return null;
    }
    const option = (row: OptionRow) => ({ ...(row.id ? { id: row.id } : {}), name: row.name, priceCents: row.priceCents, isAvailable: row.isAvailable });
    return {
      categoryId: form.categoryId,
      productType: form.productType,
      name: form.name,
      description: form.description,
      ingredients: form.ingredients,
      basePriceCents: form.basePriceCents,
      isAvailable: form.isAvailable,
      isFeatured: form.isFeatured,
      isVisibleWhatsapp: form.isVisibleWhatsapp,
      variants: form.variants.map(option),
      extras: form.extras.map(option),
      comboItems:
        form.productType === "COMBO"
          ? form.comboItems.map((row) => ({ productId: row.productId, variantId: row.variantId, quantity: row.quantity }))
          : [],
      ...(detail ? { version: detail.version } : {}),
    };
  }

  async function save() {
    const body = buildBody();
    if (!body) return;
    setSaving(true);
    const result = detail
      ? await apiFetch<{ version: number }>(`/api/products/${detail.id}`, { method: "PUT", body })
      : await apiFetch<{ id: number }>("/api/products", { method: "POST", body });
    setSaving(false);

    if (!result.ok) {
      if (result.error.code === "VERSION_CONFLICT" && detail) {
        await load(detail.id);
        return onError(result.error.message);
      }
      setErrors(result.error.details?.fields ?? {});
      return onError(result.error.message);
    }
    if (detail) return onSaved(detail.id, "Cambios guardados.", true);
    // Un producto nuevo queda abierto para agregarle la imagen.
    const id = (result.data as { id: number }).id;
    await load(id);
    onSaved(id, "Producto creado. Ya podés agregarle una imagen.");
  }

  async function uploadImage(file: File) {
    if (!detail) return;
    setUploading(true);
    const form = new FormData();
    form.append("image", file);
    const result = await apiFetch(`/api/products/${detail.id}/image`, { method: "POST", form });
    setUploading(false);
    if (fileInput.current) fileInput.current.value = "";
    if (!result.ok) return onError(result.error.message);
    await load(detail.id);
    onSaved(detail.id, "Imagen actualizada.");
  }

  async function removeImage() {
    if (!detail) return;
    const result = await apiFetch(`/api/products/${detail.id}/image`, { method: "DELETE" });
    if (!result.ok) return onError(result.error.message);
    await load(detail.id);
    onSaved(detail.id, "Imagen quitada.");
  }

  const comboCandidates = products.filter((product) => product.productType === "SIMPLE" && product.id !== detail?.id);
  const title = readOnly ? "Detalle del producto" : detail ? "Editar producto" : "Nuevo producto";

  return (
    <Drawer
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{readOnly ? "Cerrar" : "Cancelar"}</Button>
          {!readOnly && (
            <Button variant="primary" icon="check-circle" onClick={save} disabled={saving || loading || Boolean(loadError)}>
              {saving ? "Guardando…" : "Guardar cambios"}
            </Button>
          )}
        </>
      }
    >
      {loading ? (
        <div className="space-y-3" aria-busy="true">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-11 animate-pulse rounded-control bg-surface-2" />
          ))}
        </div>
      ) : loadError ? (
        <p role="alert" className="rounded-control border border-danger/40 bg-danger/10 p-3 text-sm">
          {loadError}
        </p>
      ) : (
        // La key fuerza a reiniciar los campos de importe cuando se recarga otra versión (p. ej. tras un 409).
        <div className="space-y-6" key={detail ? `v${detail.version}` : "new"}>
          {/* Imagen */}
          <section className="flex items-center gap-4">
            <div className="relative size-28 shrink-0 overflow-hidden rounded-xl bg-surface-2">
              {detail?.imageFile ? (
                <Image src={`/api/product-images/${detail.imageFile}`} alt={`Imagen de ${detail.name}`} fill sizes="112px" unoptimized className="object-cover" />
              ) : (
                <div className="grid h-full place-items-center text-subtle">
                  <Icon name="image" size={32} />
                </div>
              )}
            </div>
            {!readOnly && (
              <div className="space-y-2 text-sm">
                {detail ? (
                  <>
                    <input
                      ref={fileInput}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(event) => event.target.files?.[0] && uploadImage(event.target.files[0])}
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button icon="image" onClick={() => fileInput.current?.click()} disabled={uploading}>
                        {uploading ? "Subiendo…" : detail.imageFile ? "Cambiar imagen" : "Subir imagen"}
                      </Button>
                      {detail.imageFile && (
                        <Button variant="ghost" icon="trash" onClick={removeImage}>
                          Quitar
                        </Button>
                      )}
                    </div>
                    <p className="text-xs text-subtle">JPG, PNG o WebP · máximo 2 MB.</p>
                  </>
                ) : (
                  <p className="text-xs text-subtle">Guardá el producto para poder subir su imagen.</p>
                )}
              </div>
            )}
          </section>

          <section className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <TextField label="Nombre del producto" value={form.name} maxLength={80} disabled={readOnly} error={errors.name} onChange={(e) => set("name", e.target.value)} />
            </div>
            <SelectField
              label="Categoría"
              value={form.categoryId ?? ""}
              disabled={readOnly}
              error={errors.categoryId}
              onChange={(e) => set("categoryId", Number(e.target.value) || null)}
            >
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Tipo"
              value={form.productType}
              disabled={readOnly}
              error={errors.productType}
              onChange={(e) => set("productType", e.target.value as FormState["productType"])}
            >
              <option value="SIMPLE">Producto</option>
              <option value="COMBO">Combo / promo</option>
            </SelectField>
            <div className="sm:col-span-2">
              <TextAreaField label="Descripción" value={form.description} maxLength={500} disabled={readOnly} error={errors.description} onChange={(e) => set("description", e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <TextAreaField label="Ingredientes" value={form.ingredients} maxLength={500} disabled={readOnly} error={errors.ingredients} onChange={(e) => set("ingredients", e.target.value)} />
            </div>
            <div>
              <span className="mb-1.5 block text-sm font-medium">Precio base</span>
              <MoneyInput ariaLabel="Precio base" valueCents={form.basePriceCents} disabled={readOnly} invalid={Boolean(errors.basePriceCents)} onChange={(cents) => set("basePriceCents", cents)} />
              <p className={`mt-1 text-xs ${errors.basePriceCents ? "text-danger" : "text-subtle"}`}>
                {errors.basePriceCents ?? (form.variants.length > 0 ? "Con tamaños, se cobra el precio del tamaño elegido." : "Precio de venta.")}
              </p>
            </div>
          </section>

          <OptionsEditor title="Tamaños / variantes" field="variants" addLabel="Agregar" rows={form.variants} onChange={(rows) => set("variants", rows)} disabled={readOnly} errors={errors} />
          <OptionsEditor title="Extras opcionales" field="extras" addLabel="Agregar" rows={form.extras} onChange={(rows) => set("extras", rows)} disabled={readOnly} errors={errors} />

          {form.productType === "COMBO" && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">Productos del combo</h3>
                {!readOnly && (
                  <Button variant="primary" icon="plus" onClick={() => set("comboItems", [...form.comboItems, { key: newKey(), productId: null, variantId: null, quantity: 1 }])}>
                    Agregar
                  </Button>
                )}
              </div>
              {errors.comboItems && <p className="text-xs text-danger">{errors.comboItems}</p>}
              {form.comboItems.map((row, index) => {
                const variants = row.productId ? variantCache[row.productId] ?? [] : [];
                const update = (patch: Partial<ComboRow>) => set("comboItems", form.comboItems.map((r) => (r.key === row.key ? { ...r, ...patch } : r)));
                return (
                  <div key={row.key} className="grid grid-cols-[4.5rem_1fr_auto] gap-2 rounded-control border border-border bg-surface-2/50 p-2 sm:grid-cols-[4.5rem_1fr_9rem_auto]">
                    <input
                      type="number"
                      min={1}
                      max={99}
                      aria-label="Cantidad"
                      value={row.quantity}
                      disabled={readOnly}
                      onChange={(e) => update({ quantity: Math.max(1, Math.min(99, Number(e.target.value) || 1)) })}
                      className={inputClass}
                    />
                    <div>
                      <select
                        aria-label="Producto"
                        value={row.productId ?? ""}
                        disabled={readOnly}
                        onChange={(e) => update({ productId: Number(e.target.value) || null, variantId: null })}
                        className={`${inputClass} ${errors[`comboItems.${index}.productId`] ? "border-danger" : ""}`}
                      >
                        <option value="">Elegí un producto…</option>
                        {comboCandidates.map((product) => (
                          <option key={product.id} value={product.id}>
                            {product.name} ({product.categoryName})
                          </option>
                        ))}
                      </select>
                      {errors[`comboItems.${index}.productId`] && <p className="mt-1 text-xs text-danger">{errors[`comboItems.${index}.productId`]}</p>}
                    </div>
                    <select
                      aria-label="Tamaño"
                      value={row.variantId ?? ""}
                      disabled={readOnly || variants.length === 0}
                      onChange={(e) => update({ variantId: Number(e.target.value) || null })}
                      className={`${inputClass} col-span-2 sm:col-span-1`}
                    >
                      <option value="">{variants.length === 0 ? "Sin tamaños" : "Cualquier tamaño"}</option>
                      {variants.map((variant) => (
                        <option key={variant.id} value={variant.id}>
                          {variant.name}
                        </option>
                      ))}
                    </select>
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => set("comboItems", form.comboItems.filter((r) => r.key !== row.key))}
                        className="row-start-1 grid size-11 place-items-center rounded-control text-danger hover:bg-danger/10 sm:row-start-auto"
                        style={{ gridColumnStart: 3 }}
                        aria-label="Quitar producto del combo"
                      >
                        <Icon name="trash" size={18} />
                      </button>
                    )}
                  </div>
                );
              })}
            </section>
          )}

          <section className="divide-y divide-border rounded-control border border-border px-4">
            <Toggle label="Disponible" description="Si no, se muestra “Sin stock” y no se ofrece." checked={form.isAvailable} onChange={(v) => set("isAvailable", v)} disabled={readOnly} />
            <Toggle label="Producto destacado" checked={form.isFeatured} onChange={(v) => set("isFeatured", v)} disabled={readOnly} />
            <Toggle label="Visible en WhatsApp" description="La IA de WhatsApp solo ofrece productos visibles." checked={form.isVisibleWhatsapp} onChange={(v) => set("isVisibleWhatsapp", v)} disabled={readOnly} />
          </section>

          {detail && detail.priceHistory.length > 0 && (
            <section>
              <h3 className="mb-2 font-semibold">Historial de precios</h3>
              <ul className="divide-y divide-border rounded-control border border-border text-sm">
                {detail.priceHistory.map((change) => (
                  <li key={change.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <span className="min-w-0 truncate">{change.label}</span>
                    <span className="tabular text-right">
                      {change.oldPriceCents === null ? (
                        <span className="text-subtle">alta</span>
                      ) : (
                        <span className="text-muted line-through">{formatCents(change.oldPriceCents)}</span>
                      )}{" "}
                      → <strong>{change.newPriceCents === null ? "—" : formatCents(change.newPriceCents)}</strong>
                      <span className="block text-xs text-subtle">
                        {dateFormat.format(new Date(change.changedAt))} · {change.changedByName ?? "sistema"}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Drawer>
  );
}
