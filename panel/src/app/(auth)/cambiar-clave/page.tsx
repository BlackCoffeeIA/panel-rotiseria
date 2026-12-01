import type { Metadata } from "next";
import Link from "next/link";
import { ChangePasswordForm } from "@/components/auth/ChangePasswordForm";
import { Logo } from "@/components/layout/Logo";
import { PASSWORD_MIN_LENGTH } from "@/lib/auth/password";
import { requireSessionAllowingPendingPassword } from "@/lib/auth/session";
import { homePathFor } from "@/lib/navigation";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Cambiar contraseña" };

/**
 * Cambio de la propia contraseña. Con una contraseña provisoria (primer administrador o asignada por un ADMIN) es la
 * única pantalla disponible: el servidor bloquea el resto hasta que la persona elija una propia.
 */
export default async function ChangePasswordPage() {
  const session = await requireSessionAllowingPendingPassword();
  const pending = session.user.mustChangePassword;
  const home = homePathFor(session.user.role);

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex justify-center">
          <Logo size={140} />
        </div>
        <div className="rounded-card border border-border bg-surface p-6 shadow-2xl sm:p-8">
          <h1 className="text-xl font-bold">{pending ? "Elegí tu contraseña" : "Cambiar contraseña"}</h1>
          <p className="mb-6 mt-1 text-sm text-muted">
            {pending
              ? `Hola, ${session.user.displayName}. Tu contraseña es provisoria: para seguir, elegí una propia que solo vos sepas.`
              : "Ingresá tu contraseña actual y la nueva. Se van a cerrar tus sesiones en otros dispositivos."}
          </p>
          <ChangePasswordForm minLength={PASSWORD_MIN_LENGTH} redirectTo={home} pending={pending} />
        </div>
        {!pending && (
          <p className="mt-6 text-center text-sm">
            <Link href={home} className="inline-flex min-h-11 items-center px-2 font-medium text-brand hover:underline">
              Volver al panel
            </Link>
          </p>
        )}
      </div>
    </main>
  );
}
