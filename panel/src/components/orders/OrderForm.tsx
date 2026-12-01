"use client";

import { useEffect, useMemo, useState } from "react";
import { CustomerForm } from "@/components/customers/CustomerForm";
import { Button } from "@/components/ui/Button";
import { SelectField, TextAreaField, TextField, Toggle } from "@/components/ui/forms";
import { Icon } from "@/components/ui/Icon";
import { Drawer } from "@/components/ui/overlays";
import { apiFetch } from "@/lib/client/api";
import { formatCents } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import type { DeliveryType } from "@/lib/orders/status";
import type { CustomerDetail, CustomerListItem } from "@/lib/repositories/customers";
import type { OrderableProduct, OrderDetail } from "@/lib/repositories/orders";

interface CatalogData {
  products: OrderableProduct[];
  zones: { id: number; name: string; feeCents: number }[];
  paymentMethods: { code: string; name: string }[];
  /** `deliveryZonesEnabled` apagado: el delivery no pide zona y el envío es sin cargo. */
  rules: { minOrderCents: number; pickupEnabled: boolean; deliveryEnabled: boolean; deliveryZonesEnabled: boolean };
}

interface CartLine {
  key: number;
  productId: number;
  variantId: number | null;
  quantity: number;
  extraIds: number[];
}

interface Quote {
  items: { lineTotalCents: number }[];
  subtotalCents: number;
  deliveryFeeCents: number;
  totalCents: number;
}

type AddressChoice = number | "new";

let lineKey = 0;
const nextKey = () => ++lineKey;

/** Selector de producto: tamaño obligatorio si tiene, extras opcionales y cantidad. */
function ProductConfigurator({ product, onAdd, onCancel }: { product: OrderableProduct; onAdd: (line: Omit<CartLine, "key">) => void; onCancel: () => void }) {
  const firstVariant = product.variants.find((v) => v.isAvailable)?.id ?? null;
  const [variantId, setVariantId] = useState<number | null>(firstVariant);
  const [extraIds, setExtraIds] = useState<number[]>([]);
  const [quantity, setQuantity] = useState(1);
  return (
    <div className="rounded-card border-2 border-brand/60 bg-surface-2 p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h4 className="font-semibold">{product.name}</h4>
        <button type="button" onClick={onCancel} className="grid size-11 place-items-center rounded-control text-muted hover:bg-surface-3" aria-label="Cerrar selector">
          <Icon name="close" size={18} />
        </button>
      </div>
      {product.variants.length > 0 && (
        <fieldset className="mb-3">
          <legend className="mb-1.5 text-sm font-medium">Tamaño</legend>
          <div className="flex flex-wrap gap-2">
            {product.variants.map((variant) => (
              <button
                key={variant.id}
                type="button"
                disabled={!variant.isAvailable}
                aria-pressed={variantId === variant.id}
                onClick={() => setVariantId(variant.id)}
                className={`min-h-11 rounded-control border px-3 py-1.5 text-left text-sm disabled:cursor-not-allowed disabled:opacity-40 ${
                  variantId === variant.id ? "border-brand bg-brand-soft" : "border-border bg-surface hover:bg-surface-3"
                }`}
              >
                {variant.name}
                <span className="tabular block text-xs text-muted">{variant.isAvailable ? formatCents(variant.priceCents) : "Sin stock"}</span>
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {product.extras.length > 0 && (
        <fieldset className="mb-3">
          <legend className="mb-1.5 text-sm font-medium">Extras</legend>
          <div className="flex flex-wrap gap-2">
            {product.extras.map((extra) => {
              const checked = extraIds.includes(extra.id);
              return (
                <button
                  key={extra.id}
                  type="button"
                  disabled={!extra.isAvailable}
                  aria-pressed={checked}
                  onClick={() => setExtraIds((ids) => (checked ? ids.filter((id) => id !== extra.id) : [...ids, extra.id]))}
                  className={`min-h-11 rounded-control border px-3 py-1.5 text-sm disabled:opacity-40 ${checked ? "border-brand bg-brand-soft" : "border-border bg-surface hover:bg-surface-3"}`}
                >
                  {checked && <Icon name="check-circle" size={14} className="mr-1 inline" />}
                  {extra.name} <span className="tabular text-xs text-muted">+{formatCents(extra.priceCents)}</span>
                </button>
              );
            })}
          </div>
        </fieldset>
      )}
      <div className="flex items-center gap-3">
        <QuantityStepper value={quantity} onChange={setQuantity} label={product.name} />
        <Button
          variant="primary"
          icon="plus"
          className="flex-1"
          disabled={product.variants.length > 0 && variantId === null}
          onClick={() => onAdd({ productId: product.id, variantId: product.variants.length > 0 ? variantId : null, quantity, extraIds })}
        >
          Agregar
        </Button>
      </div>
    </div>
  );
}

function QuantityStepper({ value, onChange, label }: { value: number; onChange: (value: number) => void; label: string }) {
  return (
    <div className="flex items-center rounded-control border border-border bg-surface" role="group" aria-label={`Cantidad de ${label}`}>
      <button type="button" className="grid size-11 place-items-center text-lg font-bold disabled:opacity-40" disabled={value <= 1} onClick={() => onChange(value - 1)} aria-label="Restar uno">
        −
      </button>
      <span className="tabular w-8 text-center font-semibold" aria-live="polite">
        {value}
      </span>
      <button type="button" className="grid size-11 place-items-center text-lg font-bold disabled:opacity-40" disabled={value >= 99} onClick={() => onChange(value + 1)} aria-label="Sumar uno">
        +
      </button>
    </div>
  );
}

/** Búsqueda de clientes por nombre o teléfono, con alta rápida. */
function CustomerPicker({ onSelect }: { onSelect: (id: number) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<CustomerListItem[]>([]);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) return;
    const timer = setTimeout(async () => {
      const result = await apiFetch<{ items: CustomerListItem[] }>(`/api/customers?q=${encodeURIComponent(q.trim())}`);
      if (result.ok) setResults(result.data.items.slice(0, 6));
    }, 300);
    return () => clearTimeout(timer);
  }, [q]);

  return (
    <div className="space-y-2">
      {/* En el celular el buscador va a todo el ancho y "Nuevo cliente" debajo. */}
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-1 basis-full sm:basis-auto">
          <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar cliente por nombre o teléfono…"
            aria-label="Buscar cliente"
            className="h-11 w-full rounded-control border border-border bg-surface-2 pl-10 pr-3 text-sm placeholder:text-subtle focus:border-brand focus:outline-none"
          />
        </div>
        <Button icon="plus" onClick={() => setCreating(true)}>
          Nuevo cliente
        </Button>
      </div>
      {q.trim().length >= 2 && (
        <ul className="divide-y divide-border/60 rounded-control border border-border">
          {results.length === 0 ? (
            <li className="p-3 text-sm text-muted">Sin resultados. Podés crear el cliente con “Nuevo cliente”.</li>
          ) : (
            results.map((customer) => (
              <li key={customer.id}>
                <button type="button" onClick={() => onSelect(customer.id)} className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-surface-2">
                  <span className="font-medium">{customer.fullName}</span>
                  <span className="tabular text-muted">{formatPhone(customer.phoneE164)}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
      {creating && (
        <CustomerForm
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            onSelect(id);
          }}
          onOpenExisting={(id) => {
            setCreating(false);
            onSelect(id);
          }}
        />
      )}
    </div>
  );
}

/**
 * Alta y edición de pedidos. Los importes que se muestran los calcula el servidor (`/api/orders/quote`);
 * el formulario solo envía ids y cantidades.
 */
export function OrderForm({ orderId, onClose, onSaved }: { orderId: number | null; onClose: () => void; onSaved: (id: number, message: string) => void }) {
  const editing = orderId !== null;
  const [catalog, setCatalog] = useState<CatalogData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const [customer, setCustomer] = useState<CustomerDetail | null>(null);
  const [deliveryType, setDeliveryType] = useState<DeliveryType>("PICKUP");
  const [addressChoice, setAddressChoice] = useState<AddressChoice>("new");
  const [newAddress, setNewAddress] = useState({ street: "", details: "", deliveryInstructions: "" });
  const [saveAddress, setSaveAddress] = useState(true);
  const [zoneId, setZoneId] = useState<number | null>(null);
  const [paymentMethod, setPaymentMethod] = useState("");
  const [kitchenNotes, setKitchenNotes] = useState("");
  const [lines, setLines] = useState<CartLine[]>([]);
  const [productSearch, setProductSearch] = useState("");
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [configuring, setConfiguring] = useState<OrderableProduct | null>(null);
  const [quoteResult, setQuote] = useState<Quote | null>(null);
  const [quoteErrorResult, setQuoteError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function selectCustomer(id: number, keepAddress = false) {
    const result = await apiFetch<CustomerDetail>(`/api/customers/${id}`);
    if (!result.ok) return setMessage(result.error.message);
    setCustomer(result.data);
    if (keepAddress) return;
    const preferred = result.data.addresses.find((a) => a.isDefault) ?? result.data.addresses[0];
    setAddressChoice(preferred ? preferred.id : "new");
    if (preferred?.zoneId) setZoneId(preferred.zoneId);
  }

  // Carga inicial: catálogo y, si se edita, el pedido.
  useEffect(() => {
    void (async () => {
      const catalogResult = await apiFetch<CatalogData>("/api/orders/catalog");
      if (!catalogResult.ok) return setLoadError(catalogResult.error.message);
      setCatalog(catalogResult.data);
      setPaymentMethod((current) => current || catalogResult.data.paymentMethods[0]?.code || "");
      if (!catalogResult.data.rules.pickupEnabled && catalogResult.data.rules.deliveryEnabled) setDeliveryType("DELIVERY");
      if (orderId === null) return;
      const orderResult = await apiFetch<OrderDetail>(`/api/orders/${orderId}`);
      if (!orderResult.ok) return setLoadError(orderResult.error.message);
      const order = orderResult.data;
      setVersion(order.version);
      setDeliveryType(order.deliveryType);
      setPaymentMethod(order.paymentMethod);
      setKitchenNotes(order.kitchenNotes);
      setZoneId(order.deliveryZoneId);
      if (order.deliveryStreet) {
        // La dirección del pedido es una copia: se edita como dirección escrita.
        setAddressChoice("new");
        setNewAddress({ street: order.deliveryStreet, details: order.deliveryDetails, deliveryInstructions: order.deliveryInstructions });
        setSaveAddress(false);
      }
      setLines(
        order.items.map((item) => ({
          key: nextKey(),
          productId: item.productId,
          variantId: item.variantId,
          quantity: item.quantity,
          extraIds: item.extras.map((e) => e.extraId).filter((id): id is number => id !== null),
        })),
      );
      await selectCustomer(order.customerId, true);
    })();
  }, [orderId]);

  const productsById = useMemo(() => new Map(catalog?.products.map((p) => [p.id, p]) ?? []), [catalog]);
  const categories = useMemo(() => {
    const map = new Map<number, string>();
    catalog?.products.forEach((p) => map.set(p.categoryId, p.categoryName));
    return [...map.entries()];
  }, [catalog]);
  const visibleProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return (catalog?.products ?? []).filter((p) => (categoryId === null || p.categoryId === categoryId) && (!q || p.name.toLowerCase().includes(q)));
  }, [catalog, productSearch, categoryId]);

  const itemsBody = lines.map(({ productId, variantId, quantity, extraIds }) => ({ productId, variantId, quantity, extraIds }));

  // Cotización en el servidor (debounce 400 ms) cada vez que cambian ítems, entrega o zona.
  const zonesEnabled = catalog?.rules.deliveryZonesEnabled ?? true;
  const quoteKey = JSON.stringify({ itemsBody, deliveryType, zoneId, paymentMethod, zonesEnabled });
  const quotable = lines.length > 0 && Boolean(paymentMethod) && (deliveryType === "PICKUP" || !zonesEnabled || zoneId !== null);
  useEffect(() => {
    if (!quotable) return;
    const timer = setTimeout(async () => {
      const result = await apiFetch<Quote>("/api/orders/quote", {
        method: "POST",
        body: { deliveryType, zoneId: zonesEnabled ? zoneId : null, paymentMethod, items: itemsBody },
      });
      if (result.ok) {
        setQuote(result.data);
        setQuoteError(null);
        // Los errores de ítems de una cotización anterior ya no aplican.
        setErrors((current) => Object.fromEntries(Object.entries(current).filter(([field]) => !field.startsWith("items"))));
      } else {
        setQuote(null);
        setQuoteError(result.error.message);
        setErrors(result.error.details?.fields ?? {});
      }
    }, 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- quoteKey resume las dependencias
  }, [quoteKey]);

  function lineLabel(line: CartLine) {
    const product = productsById.get(line.productId);
    if (!product) return { name: "Producto no disponible", detail: "" };
    const variant = product.variants.find((v) => v.id === line.variantId);
    const extras = product.extras.filter((e) => line.extraIds.includes(e.id)).map((e) => e.name);
    return { name: product.name, detail: [variant?.name, extras.length ? `+ ${extras.join(", ")}` : ""].filter(Boolean).join(" · ") };
  }

  async function submit(confirm: boolean) {
    if (!customer) return setErrors({ customerId: "Elegí un cliente." });
    setSaving(true);
    setMessage(null);
    const body: Record<string, unknown> = {
      deliveryType,
      paymentMethod,
      kitchenNotes,
      items: itemsBody,
    };
    if (deliveryType === "DELIVERY") {
      body.zoneId = zonesEnabled ? zoneId : null;
      if (addressChoice === "new") {
        body.address = newAddress;
        body.saveAddress = saveAddress;
      } else body.addressId = addressChoice;
    }
    const result = editing
      ? await apiFetch<{ version: number }>(`/api/orders/${orderId}`, { method: "PATCH", body: { ...body, version } })
      : await apiFetch<{ id: number; number: number }>("/api/orders", { method: "POST", body: { ...body, customerId: customer.id, confirm } });
    setSaving(false);
    if (result.ok) {
      if (editing) return onSaved(orderId, "Pedido actualizado.");
      const created = result.data as { id: number; number: number };
      return onSaved(created.id, confirm ? `Pedido #${created.number} creado y confirmado.` : `Pedido #${created.number} creado.`);
    }
    setErrors(result.error.details?.fields ?? {});
    setMessage(result.status === 409 ? "Otra persona modificó este pedido mientras lo editabas. Cerrá el formulario y volvé a abrirlo." : result.error.message);
  }

  // Sin datos suficientes no se muestra una cotización vieja.
  const quote = quotable ? quoteResult : null;
  const quoteError = quotable ? quoteErrorResult : null;
  const zoneOfChoice = customer?.addresses.find((a) => a.id === addressChoice)?.zoneId ?? null;
  const ready = Boolean(catalog) && (!editing || version !== null);

  return (
    <Drawer
      wide
      title={editing ? "Editar pedido" : "Nuevo pedido"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          {editing ? (
            <Button variant="primary" onClick={() => submit(false)} disabled={saving || !ready}>
              {saving ? "Guardando…" : "Guardar cambios"}
            </Button>
          ) : (
            <>
              <Button onClick={() => submit(false)} disabled={saving || !ready}>
                Guardar
              </Button>
              <Button variant="primary" icon="check-circle" onClick={() => submit(true)} disabled={saving || !ready}>
                {saving ? "Guardando…" : "Guardar y confirmar"}
              </Button>
            </>
          )}
        </>
      }
    >
      {loadError ? (
        <p role="alert" className="rounded-control border border-danger/40 bg-danger/10 p-3 text-sm">
          {loadError}
        </p>
      ) : !ready || !catalog ? (
        <div className="space-y-3" aria-busy="true">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-11 animate-pulse rounded-control bg-surface-2" />
          ))}
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
          <div className="space-y-6">
            {/* Cliente */}
            <section>
              <h3 className="mb-2 font-semibold">1. Cliente</h3>
              {customer ? (
                <div className="flex items-center justify-between gap-3 rounded-control border border-border bg-surface-2 p-3">
                  <span>
                    <span className="block font-medium">{customer.fullName}</span>
                    <span className="tabular text-sm text-muted">{formatPhone(customer.phoneE164)}</span>
                  </span>
                  {!editing && (
                    <Button variant="ghost" onClick={() => setCustomer(null)}>
                      Cambiar
                    </Button>
                  )}
                </div>
              ) : (
                <CustomerPicker onSelect={(id) => void selectCustomer(id)} />
              )}
              {errors.customerId && <p className="mt-1 text-xs text-danger">{errors.customerId}</p>}
            </section>

            {/* Entrega */}
            <section>
              <h3 className="mb-2 font-semibold">2. Entrega</h3>
              <div className="mb-3 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tipo de entrega">
                {(["DELIVERY", "PICKUP"] as const).map((type) => {
                  const enabled = type === "DELIVERY" ? catalog.rules.deliveryEnabled : catalog.rules.pickupEnabled;
                  return (
                    <button
                      key={type}
                      type="button"
                      role="radio"
                      aria-checked={deliveryType === type}
                      disabled={!enabled}
                      onClick={() => setDeliveryType(type)}
                      className={`inline-flex h-12 items-center justify-center gap-2 rounded-control border text-sm font-semibold disabled:opacity-40 ${
                        deliveryType === type ? "border-brand bg-brand-soft" : "border-border bg-surface-2 hover:bg-surface-3"
                      }`}
                    >
                      <Icon name={type === "DELIVERY" ? "scooter" : "store"} size={18} />
                      {type === "DELIVERY" ? "Delivery" : "Retiro en local"}
                      {!enabled && " (deshabilitado)"}
                    </button>
                  );
                })}
              </div>
              {errors.deliveryType && <p className="mb-2 text-xs text-danger">{errors.deliveryType}</p>}
              {deliveryType === "DELIVERY" && (
                <div className="space-y-3">
                  {customer && customer.addresses.length > 0 && !editing && (
                    <div className="space-y-2" role="radiogroup" aria-label="Dirección de entrega">
                      {customer.addresses.map((address) => (
                        <button
                          key={address.id}
                          type="button"
                          role="radio"
                          aria-checked={addressChoice === address.id}
                          onClick={() => {
                            setAddressChoice(address.id);
                            if (address.zoneId) setZoneId(address.zoneId);
                          }}
                          className={`flex min-h-11 w-full items-start gap-2 rounded-control border p-3 text-left text-sm ${
                            addressChoice === address.id ? "border-brand bg-brand-soft" : "border-border bg-surface-2 hover:bg-surface-3"
                          }`}
                        >
                          <Icon name="map-pin" size={16} className="mt-0.5 shrink-0 text-brand" />
                          <span>
                            {address.street}
                            {address.details && `, ${address.details}`}
                            <span className="block text-xs text-muted">
                              {[address.label, address.zoneName ?? "sin zona", address.deliveryInstructions].filter(Boolean).join(" · ")}
                            </span>
                          </span>
                        </button>
                      ))}
                      <button
                        type="button"
                        role="radio"
                        aria-checked={addressChoice === "new"}
                        onClick={() => setAddressChoice("new")}
                        className={`flex min-h-11 w-full items-center gap-2 rounded-control border p-3 text-left text-sm ${
                          addressChoice === "new" ? "border-brand bg-brand-soft" : "border-border bg-surface-2 hover:bg-surface-3"
                        }`}
                      >
                        <Icon name="plus" size={16} /> Otra dirección
                      </button>
                    </div>
                  )}
                  {addressChoice === "new" && (
                    <div className="space-y-3 rounded-control border border-border p-3">
                      <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
                        <TextField label="Dirección" value={newAddress.street} maxLength={150} placeholder="Av. Rivadavia 1250" error={errors["address.street"] ?? errors.address} onChange={(e) => setNewAddress((a) => ({ ...a, street: e.target.value }))} />
                        <TextField label="Piso / depto" value={newAddress.details} maxLength={100} onChange={(e) => setNewAddress((a) => ({ ...a, details: e.target.value }))} />
                      </div>
                      <TextField label="Indicaciones de entrega" value={newAddress.deliveryInstructions} maxLength={300} placeholder="Timbre, portón…" onChange={(e) => setNewAddress((a) => ({ ...a, deliveryInstructions: e.target.value }))} />
                      {!editing && customer && <Toggle label="Guardar en la ficha del cliente" checked={saveAddress} onChange={setSaveAddress} />}
                    </div>
                  )}
                  {zonesEnabled ? (
                    <>
                      <SelectField label="Zona de delivery (define el costo de envío)" value={zoneId ?? ""} error={errors.zoneId} onChange={(e) => setZoneId(Number(e.target.value) || null)}>
                        <option value="">Elegí una zona…</option>
                        {catalog.zones.map((zone) => (
                          <option key={zone.id} value={zone.id}>
                            {zone.name} — {formatCents(zone.feeCents)}
                          </option>
                        ))}
                      </SelectField>
                      {addressChoice !== "new" && zoneOfChoice === null && <p className="text-xs text-warning">La dirección guardada no tiene zona: elegila para calcular el envío.</p>}
                    </>
                  ) : (
                    <p className="text-sm text-muted">Envío sin cargo (las zonas de delivery están apagadas).</p>
                  )}
                </div>
              )}
            </section>

            {/* Productos */}
            <section>
              <h3 className="mb-2 font-semibold">3. Productos</h3>
              <div className="mb-2 flex flex-wrap gap-2">
                <div className="relative min-w-48 flex-1">
                  <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                  <input
                    type="search"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="Buscar producto…"
                    aria-label="Buscar producto"
                    className="h-11 w-full rounded-control border border-border bg-surface-2 pl-10 pr-3 text-sm placeholder:text-subtle focus:border-brand focus:outline-none"
                  />
                </div>
                <select
                  aria-label="Categoría"
                  value={categoryId ?? ""}
                  onChange={(e) => setCategoryId(Number(e.target.value) || null)}
                  className="h-11 rounded-control border border-border bg-surface-2 px-3 text-sm focus:border-brand focus:outline-none"
                >
                  <option value="">Todas las categorías</option>
                  {categories.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
              {configuring ? (
                <ProductConfigurator
                  key={configuring.id}
                  product={configuring}
                  onCancel={() => setConfiguring(null)}
                  onAdd={(line) => {
                    setLines((current) => [...current, { ...line, key: nextKey() }]);
                    setConfiguring(null);
                  }}
                />
              ) : (
                <ul className="grid max-h-72 gap-2 overflow-y-auto sm:grid-cols-2">
                  {visibleProducts.map((product) => {
                    const from = product.variants.length > 0 ? Math.min(...product.variants.filter((v) => v.isAvailable).map((v) => v.priceCents)) : product.basePriceCents;
                    return (
                      <li key={product.id}>
                        <button
                          type="button"
                          disabled={!product.isAvailable}
                          onClick={() => {
                            if (product.variants.length === 0 && product.extras.length === 0) {
                              setLines((current) => [...current, { key: nextKey(), productId: product.id, variantId: null, quantity: 1, extraIds: [] }]);
                            } else setConfiguring(product);
                          }}
                          className="flex min-h-14 w-full items-center justify-between gap-2 rounded-control border border-border bg-surface-2 px-3 py-2 text-left text-sm hover:bg-surface-3 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{product.name}</span>
                            <span className="text-xs text-muted">{product.categoryName}</span>
                          </span>
                          <span className="tabular shrink-0 text-xs">
                            {!product.isAvailable ? "Sin stock" : Number.isFinite(from) ? `${product.variants.length > 0 ? "desde " : ""}${formatCents(from)}` : "—"}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                  {visibleProducts.length === 0 && <li className="p-3 text-sm text-muted">No hay productos que coincidan.</li>}
                </ul>
              )}
            </section>

            {/* Pago y notas */}
            <section className="grid gap-3 sm:grid-cols-2">
              <SelectField label="4. Pago previsto" value={paymentMethod} error={errors.paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                {catalog.paymentMethods.map((method) => (
                  <option key={method.code} value={method.code}>
                    {method.name}
                  </option>
                ))}
              </SelectField>
              <p className="self-end pb-2 text-xs text-subtle">El cobro se registra aparte, desde el detalle del pedido, cuando se comprueba.</p>
              <div className="sm:col-span-2">
                <TextAreaField label="Notas para cocina" value={kitchenNotes} maxLength={500} placeholder="Sin cebolla, bien cocida…" error={errors.kitchenNotes} onChange={(e) => setKitchenNotes(e.target.value)} />
              </div>
            </section>
          </div>

          {/* Resumen */}
          <aside className="h-fit space-y-3 rounded-card border border-border bg-surface-2/60 p-4 lg:sticky lg:top-0">
            <h3 className="font-semibold">Resumen del pedido</h3>
            {lines.length === 0 ? (
              <p className="text-sm text-muted">Agregá productos desde la lista.</p>
            ) : (
              <ul className="space-y-2">
                {lines.map((line, index) => {
                  const label = lineLabel(line);
                  const lineError = errors[`items.${index}.productId`] ?? errors[`items.${index}.variantId`] ?? errors[`items.${index}.extraIds`];
                  return (
                    <li key={line.key} className={`rounded-control border p-2 text-sm ${lineError ? "border-danger/60" : "border-border"}`}>
                      <div className="flex items-start justify-between gap-2">
                        <span className="min-w-0">
                          <span className="block font-medium">{label.name}</span>
                          {label.detail && <span className="block text-xs text-muted">{label.detail}</span>}
                        </span>
                        <button
                          type="button"
                          onClick={() => setLines((current) => current.filter((l) => l.key !== line.key))}
                          className="grid size-11 shrink-0 place-items-center rounded-control text-danger hover:bg-danger/10"
                          aria-label={`Quitar ${label.name}`}
                        >
                          <Icon name="trash" size={16} />
                        </button>
                      </div>
                      <div className="mt-1 flex items-center justify-between">
                        <QuantityStepper value={line.quantity} label={label.name} onChange={(quantity) => setLines((current) => current.map((l) => (l.key === line.key ? { ...l, quantity } : l)))} />
                        <span className="tabular font-semibold">{quote?.items[index] ? formatCents(quote.items[index]!.lineTotalCents) : "…"}</span>
                      </div>
                      {lineError && <p className="mt-1 text-xs text-danger">{lineError}</p>}
                    </li>
                  );
                })}
              </ul>
            )}
            {errors.items && <p className="text-xs text-danger">{errors.items}</p>}
            <dl className="space-y-1 border-t border-border pt-3 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted">Subtotal</dt>
                <dd className="tabular">{quote ? formatCents(quote.subtotalCents) : "—"}</dd>
              </div>
              {deliveryType === "DELIVERY" && (
                <div className="flex justify-between">
                  <dt className="text-muted">Envío</dt>
                  <dd className="tabular">{quote ? formatCents(quote.deliveryFeeCents) : "—"}</dd>
                </div>
              )}
              <div className="flex justify-between text-xl font-bold">
                <dt>Total</dt>
                <dd className="tabular">{quote ? formatCents(quote.totalCents) : "—"}</dd>
              </div>
            </dl>
            <p className="text-xs text-subtle">Importes calculados por el servidor con los precios vigentes del catálogo.</p>
            {catalog.rules.minOrderCents > 0 && <p className="text-xs text-subtle">Pedido mínimo: {formatCents(catalog.rules.minOrderCents)} (sin envío).</p>}
            {quoteError && (
              <p role="status" className="rounded-control border border-warning/40 bg-warning/10 p-2 text-xs text-warning">
                {quoteError}
              </p>
            )}
            {message && (
              <p role="alert" className="rounded-control border border-danger/40 bg-danger/10 p-2 text-sm">
                {message}
              </p>
            )}
          </aside>
        </div>
      )}
    </Drawer>
  );
}
