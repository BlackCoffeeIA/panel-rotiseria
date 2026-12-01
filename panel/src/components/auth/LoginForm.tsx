"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Icon } from "@/components/ui/Icon";

interface ApiError {
  error?: { code?: string; message?: string; details?: { fields?: Record<string, string> } };
}

export function LoginForm({ next }: { next: string | null }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  // El botón se habilita solo cuando el JavaScript cargó: sin JS el formulario no debe enviarse
  // de forma nativa (las credenciales nunca pueden viajar en la URL).
  const [ready, setReady] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- marca de hidratación intencional
  useEffect(() => setReady(true), []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    setFields({});

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: form.get("username"), password: form.get("password"), next }),
      });

      if (response.ok) {
        // El servidor valida el destino según el rol: nunca permite salir del panel.
        const body = (await response.json()) as { redirectTo: string };
        router.replace(body.redirectTo);
        router.refresh();
        return;
      }

      const body = (await response.json().catch(() => ({}))) as ApiError;
      setFields(body.error?.details?.fields ?? {});
      setError(body.error?.message ?? "No se pudo iniciar sesión.");
    } catch {
      setError("Sin conexión con el servidor. Revisá la red y reintentá.");
    }
    setPending(false);
  }

  const inputClass =
    "mt-1.5 block h-12 w-full rounded-control border border-border bg-surface-2 px-4 text-base text-fg placeholder:text-subtle focus:border-brand focus:outline-none";

  return (
    <form method="post" action="/api/auth/login" onSubmit={handleSubmit} noValidate className="space-y-4">
      <div>
        <label htmlFor="username" className="text-sm font-medium">
          Usuario
        </label>
        <input
          id="username"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          className={inputClass}
          aria-invalid={Boolean(fields.username)}
          aria-describedby={fields.username ? "username-error" : undefined}
        />
        {fields.username && (
          <p id="username-error" className="mt-1 text-sm text-danger">
            {fields.username}
          </p>
        )}
      </div>

      <div>
        <label htmlFor="password" className="text-sm font-medium">
          Contraseña
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className={inputClass}
          aria-invalid={Boolean(fields.password)}
          aria-describedby={fields.password ? "password-error" : undefined}
        />
        {fields.password && (
          <p id="password-error" className="mt-1 text-sm text-danger">
            {fields.password}
          </p>
        )}
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-control border border-danger/40 bg-danger/10 px-3 py-2.5 text-sm">
          <Icon name="alert" size={18} className="mt-0.5 shrink-0 text-danger" />
          <span>{error}</span>
        </div>
      )}

      <button
        type="submit"
        disabled={pending || !ready}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-control bg-brand text-base font-semibold text-white transition-colors hover:bg-brand-strong disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Icon name="lock" size={18} />
        {!ready ? "Cargando…" : pending ? "Ingresando…" : "Ingresar"}
      </button>
    </form>
  );
}
