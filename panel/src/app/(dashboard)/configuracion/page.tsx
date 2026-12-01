import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/PageHeader";
import { SettingsEditor } from "@/components/settings/SettingsEditor";
import { can } from "@/lib/auth/permissions";
import { requirePagePermission } from "@/lib/auth/session";
import { getSettingsSnapshot } from "@/lib/services/settings";
import { getUsers } from "@/lib/services/users";

export const metadata: Metadata = { title: "Configuración" };

export default async function SettingsPage() {
  const session = await requirePagePermission("settings:read");
  const role = session.user.role;
  return (
    <>
      <PageHeader icon="settings" title="Configuración" subtitle="Personalizá el sistema según las necesidades de tu pizzería" />
      <SettingsEditor
        initial={await getSettingsSnapshot()}
        canEdit={can(role, "settings:write")}
        canConnect={can(role, "whatsapp:connect")}
        canManageMessages={can(role, "chats:write")}
        canConfigureAi={can(role, "ai:configure")}
        users={can(role, "users:manage") ? await getUsers() : null}
        currentUserId={session.user.id}
      />
    </>
  );
}
