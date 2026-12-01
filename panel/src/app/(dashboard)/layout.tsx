import { cookies } from "next/headers";
import { AppShell } from "@/components/layout/AppShell";
import { Logo } from "@/components/layout/Logo";
import { can, ROLE_LABELS } from "@/lib/auth/permissions";
import { requireSession } from "@/lib/auth/session";
import { navItemsFor } from "@/lib/navigation";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";

// Siempre dinámico: depende de la sesión.
export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  // Nota: el layout arma la navegación; la protección real la hace cada página
  // con requirePagePermission (los layouts no se re-ejecutan en cada navegación).
  const session = await requireSession();
  const { role, displayName } = session.user;
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);

  return (
    <AppShell
      items={navItemsFor(role)}
      theme={theme}
      user={{ name: displayName, roleLabel: ROLE_LABELS[role] }}
      logo={<Logo size={176} />}
      notifications={can(role, "notifications:read")}
      whatsAppHref={can(role, "whatsapp:status") ? (can(role, "settings:read") ? "/configuracion#whatsapp" : "/chats") : null}
    >
      {children}
    </AppShell>
  );
}
