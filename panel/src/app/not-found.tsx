import Link from "next/link";

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center px-4 text-center">
      <div>
        <p className="text-6xl font-bold text-brand">404</p>
        <h1 className="mt-2 text-xl font-semibold">Página no encontrada</h1>
        <p className="mt-1 text-sm text-muted">La sección que buscás no existe.</p>
        <Link
          href="/"
          className="mt-6 inline-flex h-11 items-center rounded-control bg-brand px-5 font-semibold text-white hover:bg-brand-strong"
        >
          Volver al panel
        </Link>
      </div>
    </main>
  );
}
