"use client";

import { Icon } from "@/components/ui/Icon";

/** Error al cargar una sección: mensaje claro y reintento, sin detalles internos. */
export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const schemaOutdated = error.message.includes("migraciones pendientes");
  return (
    <div role="alert" className="mx-auto mt-10 max-w-lg rounded-card border border-danger/40 bg-danger/10 p-6 text-center">
      <Icon name="alert" size={36} className="mx-auto mb-3 text-danger" />
      <h1 className="text-lg font-semibold">No se pudo cargar esta sección</h1>
      <p className="mt-1 text-sm text-muted">
        {schemaOutdated
          ? "La base de datos tiene migraciones pendientes. Ejecutá el comando migrate y volvé a intentar."
          : "Puede ser un problema de conexión con el servidor o la base de datos."}
      </p>
      {error.digest && <p className="mt-2 text-xs text-subtle">Código: {error.digest}</p>}
      <button
        type="button"
        onClick={reset}
        className="mt-5 inline-flex h-11 items-center gap-2 rounded-control bg-brand px-5 font-semibold text-white hover:bg-brand-strong"
      >
        <Icon name="refresh" size={18} />
        Reintentar
      </button>
    </div>
  );
}
