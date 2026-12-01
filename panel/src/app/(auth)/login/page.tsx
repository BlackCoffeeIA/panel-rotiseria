import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/LoginForm";
import { Logo } from "@/components/layout/Logo";
import { getCurrentSession } from "@/lib/auth/session";
import { getBrandingSafe } from "@/lib/branding";
import { CHANGE_PASSWORD_PATH, safeRedirectPath } from "@/lib/navigation";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Iniciar sesión" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const session = await getCurrentSession();
  if (session) redirect(session.user.mustChangePassword ? CHANGE_PASSWORD_PATH : safeRedirectPath(next, session.user.role));
  const { name } = await getBrandingSafe();

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex justify-center">
          <Logo size={180} />
        </div>
        <div className="rounded-card border border-border bg-surface p-6 shadow-2xl sm:p-8">
          <h1 className="text-xl font-bold">Iniciar sesión</h1>
          <p className="mb-6 mt-1 text-sm text-muted">Ingresá con tu usuario del panel.</p>
          <LoginForm next={next ?? null} />
        </div>
        <p className="mt-6 text-center text-xs text-subtle">Acceso exclusivo para el personal de {name}.</p>
      </div>
    </main>
  );
}
