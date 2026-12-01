"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Icon } from "@/components/ui/Icon";

interface ApiError {
  error?: { code?: string; message?: string; details?: { fields?: Record<string, string> } };
}

/** Formulario de cambio de la propia contraseña. Con contraseña provisoria ofrece salir en lugar de volver. */
export function ChangePasswordForm({ minLength, redirectTo, pending: mustChange }: { minLength: number; redirectTo: string; pending: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const newPassword = String(form.get("newPassword") ?? "");
    setError(null);
    if (newPassword !== form.get("confirmPassword")) {
      setFields({ confirmPassword: "Las contraseñas no coinciden." });
      return;
    }
    setFields({});
    setPending(true);
    try {
      const response = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: form.get("currentPassword"), newPassword }),
      });
      if (response.ok) {
        router.replace(redirectTo);
        router.refresh();
        return;
      }
      const body = (await response.json().catch(() => ({}))) as ApiError;
      setFields(body.error?.details?.fields ?? {});
      setError(body.error?.message ?? "No se pudo cambiar la contraseña.");
    } catch {
      setError("Sin conexión con el servidor. Revisá la red y reintentá.");
    }
    setPending(false);
  }

  async function handleLogout() {
    setPending(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  const inputClass =
    "mt-1.5 block h-12 w-full rounded-control border border-border bg-surface-2 px-4 text-base text-fg placeholder:text-subtle focus:border-brand focus:outline-none";

  const field = (name: string, label: string, autoComplete: string, hint?: string) => (
    <div>
      <label htmlFor={name} className="text-sm font-medium">
        {label}
      </label>
      <input
        id={name}
        name={name}
        type="password"
        autoComplete={autoComplete}
        required
        className={inputClass}
        aria-invalid={Boolean(fields[name])}
        aria-describedby={fields[name] ? `${name}-error` : hint ? `${name}-hint` : undefined}
      />
      {fields[name] ? (
        <p id={`${name}-error`} className="mt-1 text-sm text-danger">
          {fields[name]}
        </p>
      ) : (
        hint && (
          <p id={`${name}-hint`} className="mt-1 text-xs text-muted">
            {hint}
          </p>
        )
      )}
    </div>
  );

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {field("currentPassword", mustChange ? "Contraseña provisoria" : "Contraseña actual", "current-password")}
      {field("newPassword", "Contraseña nueva", "new-password", `Al menos ${minLength} caracteres. Puede ser una frase.`)}
      {field("confirmPassword", "Repetí la contraseña nueva", "new-password")}

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-control border border-danger/40 bg-danger/10 px-3 py-2.5 text-sm">
          <Icon name="alert" size={18} className="mt-0.5 shrink-0 text-danger" />
          <span>{error}</span>
        </div>
      )}

      <button
        type="submit"
        disabled={pending}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-control bg-brand text-base font-semibold text-white transition-colors hover:bg-brand-strong disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Icon name="lock" size={18} />
        {pending ? "Guardando…" : "Guardar contraseña"}
      </button>
      {mustChange && (
        <button
          type="button"
          onClick={handleLogout}
          disabled={pending}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-control text-sm font-medium text-muted hover:bg-surface-2 disabled:opacity-50"
        >
          <Icon name="logout" size={18} />
          Cerrar sesión
        </button>
      )}
    </form>
  );
}
