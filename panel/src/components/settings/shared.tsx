"use client";

import { useState } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";
import { apiFetch } from "@/lib/client/api";

/** Tarjeta de Configuración (ícono + título + acción a la derecha). */
export function SettingsCard({
  id,
  icon,
  title,
  action,
  children,
  className = "",
}: {
  id?: string;
  icon: IconName;
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section id={id} className={`scroll-mt-24 rounded-card border border-border bg-surface p-5 ${className}`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Icon name={icon} size={20} className="text-brand" />
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export type ShowToast = (message: string, tone?: "success" | "error") => void;

/**
 * Guardado con el formato de errores del API: errores por campo (422) al formulario, conflicto de versión (409) →
 * aviso y recarga de los datos actuales, el resto como aviso. Devuelve los datos si salió bien.
 */
export function useSaver(showToast: ShowToast, reload: () => Promise<void>) {
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function save<T>(url: string, method: string, body: unknown, success: string): Promise<T | null> {
    setSaving(true);
    const result = await apiFetch<T>(url, { method, body });
    setSaving(false);
    if (result.ok) {
      setErrors({});
      showToast(success);
      await reload();
      return result.data;
    }
    setErrors(result.error.details?.fields ?? {});
    showToast(result.error.message, "error");
    if (result.error.code === "VERSION_CONFLICT") await reload();
    return null;
  }

  return { save, saving, errors, setErrors };
}

/** Número entero desde un campo de texto (o NaN si está vacío o no es un número). */
export const toInt = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : Number.NaN);
