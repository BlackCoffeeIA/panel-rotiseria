"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { inputClass } from "@/components/ui/forms";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/overlays";
import { apiFetch } from "@/lib/client/api";
import type { Category } from "@/lib/repositories/catalog";

/**
 * Alta, renombre, activación y borrado de categorías. Borrar es una baja lógica; si la categoría tiene productos,
 * se elige a qué otra categoría pasarlos.
 */
export function CategoryManager({
  categories,
  onClose,
  onChanged,
  onError,
}: {
  categories: Category[];
  onClose: () => void;
  onChanged: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [drafts, setDrafts] = useState(() => Object.fromEntries(categories.map((c) => [c.id, c.name])));
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<Category | null>(null);
  const [moveTo, setMoveTo] = useState("");

  async function save(category: Category, patch: Partial<{ name: string; isActive: boolean }>) {
    setBusy(true);
    const result = await apiFetch(`/api/categories/${category.id}`, {
      method: "PATCH",
      body: { name: patch.name ?? category.name, isActive: patch.isActive ?? category.isActive, sortOrder: category.sortOrder },
    });
    setBusy(false);
    if (!result.ok) return onError(result.error.details?.fields?.name ?? result.error.message);
    onChanged("Categoría actualizada.");
  }

  async function create() {
    if (!newName.trim()) return;
    setBusy(true);
    const nextOrder = Math.max(0, ...categories.map((c) => c.sortOrder)) + 1;
    const result = await apiFetch("/api/categories", { method: "POST", body: { name: newName, sortOrder: nextOrder } });
    setBusy(false);
    if (!result.ok) return onError(result.error.details?.fields?.name ?? result.error.message);
    setNewName("");
    onChanged("Categoría creada.");
  }

  async function remove(category: Category) {
    setBusy(true);
    const query = category.productCount > 0 ? `?moveTo=${encodeURIComponent(moveTo)}` : "";
    const result = await apiFetch(`/api/categories/${category.id}${query}`, { method: "DELETE" });
    setBusy(false);
    if (!result.ok) return onError(result.error.details?.fields?.moveToCategoryId ?? result.error.message);
    setDeleting(null);
    onChanged(`Categoría "${category.name}" borrada.`);
  }

  if (deleting) {
    const targets = categories.filter((c) => c.id !== deleting.id);
    const needsTarget = deleting.productCount > 0;
    const count = deleting.productCount === 1 ? "1 producto" : `${deleting.productCount} productos`;
    return (
      <Modal
        title="Borrar categoría"
        onClose={() => setDeleting(null)}
        footer={
          <>
            <Button onClick={() => setDeleting(null)}>Cancelar</Button>
            <Button variant="danger" icon="trash" disabled={busy || (needsTarget && !moveTo)} onClick={() => remove(deleting)}>
              {busy ? "Borrando…" : "Borrar"}
            </Button>
          </>
        }
      >
        <p className="text-sm">
          ¿Borrar la categoría <strong>{deleting.name}</strong>?
        </p>
        {needsTarget ? (
          <div className="mt-4">
            <label htmlFor="category-move-to" className="mb-1.5 block text-sm font-medium">
              Tiene {count}. ¿A qué categoría {deleting.productCount === 1 ? "lo pasamos" : "los pasamos"}?
            </label>
            <select id="category-move-to" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} className={inputClass}>
              <option value="">Elegí una categoría…</option>
              {targets.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.isActive ? "" : " (inactiva)"}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <p className="mt-2 text-sm text-muted">No tiene productos.</p>
        )}
        <p className="mt-4 text-xs text-muted">Los pedidos y reportes anteriores siguen mostrando su nombre.</p>
      </Modal>
    );
  }

  return (
    <Modal title="Categorías" onClose={onClose} footer={<Button onClick={onClose}>Cerrar</Button>}>
      <ul className="space-y-2">
        {categories.map((category) => (
          <li key={category.id} className="flex items-center gap-2">
            <input
              aria-label={`Nombre de ${category.name}`}
              value={drafts[category.id] ?? ""}
              maxLength={60}
              onChange={(e) => setDrafts((d) => ({ ...d, [category.id]: e.target.value }))}
              className={`${inputClass} ${category.isActive ? "" : "opacity-60"}`}
            />
            {drafts[category.id] !== category.name && (
              <Button variant="primary" disabled={busy} onClick={() => save(category, { name: drafts[category.id] })}>
                Guardar
              </Button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => save(category, { isActive: !category.isActive })}
              className={`h-11 shrink-0 rounded-control px-3 text-xs font-semibold ${category.isActive ? "bg-success/15 text-success" : "bg-surface-3 text-muted"}`}
              title={category.isActive ? "Desactivar" : "Activar"}
            >
              {category.isActive ? "Activa" : "Inactiva"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMoveTo("");
                setDeleting(category);
              }}
              className="grid size-11 shrink-0 place-items-center rounded-control text-muted hover:bg-danger/15 hover:text-danger disabled:opacity-60"
              aria-label={`Borrar ${category.name}`}
              title="Borrar categoría"
            >
              <Icon name="trash" size={18} />
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex gap-2 border-t border-border pt-4">
        <input
          aria-label="Nueva categoría"
          placeholder="Nueva categoría…"
          value={newName}
          maxLength={60}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && create()}
          className={inputClass}
        />
        <Button variant="primary" icon="plus" disabled={busy || !newName.trim()} onClick={create}>
          Crear
        </Button>
      </div>
    </Modal>
  );
}
