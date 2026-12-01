"use client";

import { useState } from "react";
import { BusinessInfoCard, OrderRulesCard } from "@/components/settings/BusinessCards";
import { NoticesCard, PaymentMethodsCard, ZonesCard } from "@/components/settings/CatalogCards";
import { HoursCard } from "@/components/settings/HoursCard";
import { UsersCard } from "@/components/settings/UsersCard";
import { AiSettingsCard } from "@/components/settings/AiSettingsCard";
import { WhatsAppSettings } from "@/components/settings/WhatsAppSettings";
import { useToast } from "@/components/ui/overlays";
import { apiFetch } from "@/lib/client/api";
import type { UserListItem } from "@/lib/repositories/users";
import type { SettingsSnapshot } from "@/lib/services/settings";

/**
 * Configuración editable. Cada tarjeta guarda por separado con control de versión; después de guardar se
 * recargan todos los datos (así cada tarjeta parte de lo que quedó en la base).
 */
export function SettingsEditor({
  initial,
  canEdit,
  canConnect,
  canManageMessages,
  canConfigureAi,
  users,
  currentUserId,
}: {
  initial: SettingsSnapshot;
  canEdit: boolean;
  canConnect: boolean;
  canManageMessages: boolean;
  canConfigureAi: boolean;
  /** Solo para ADMIN (null = no gestiona usuarios). */
  users: UserListItem[] | null;
  currentUserId: number;
}) {
  const [snapshot, setSnapshot] = useState(initial);
  const { toastNode, showToast } = useToast();

  async function reload() {
    const result = await apiFetch<SettingsSnapshot>("/api/settings");
    if (result.ok) setSnapshot(result.data);
  }

  const { business } = snapshot;
  const props = { canEdit, showToast, reload };
  const tabs: [string, string][] = [
    ["general", "General"],
    ["horarios", "Horarios"],
    ["pedidos", "Pedidos"],
    ["whatsapp", "WhatsApp"],
    ["pagos", "Métodos de pago"],
    ["delivery", "Delivery"],
    ...(users ? ([["usuarios", "Usuarios"]] as [string, string][]) : []),
  ];

  return (
    <>
      {/* En el celular las secciones van en una fila que se desliza con el dedo. */}
      <nav aria-label="Secciones de configuración" className="-mx-4 mb-6 flex gap-2 overflow-x-auto px-4 pb-1 [&>*]:shrink-0 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
        {tabs.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="flex min-h-11 items-center rounded-control border border-border bg-surface px-4 text-sm font-medium text-muted hover:bg-surface-2 hover:text-fg">
            {label}
          </a>
        ))}
      </nav>

      {/* Tarjetas acomodadas para que las columnas queden parejas, sin huecos:
          - lg (2 columnas): negocio + pedidos | horarios; WhatsApp a todo el ancho.
          - 2xl (3 columnas): negocio | pedidos | horarios (alto), con WhatsApp debajo de las dos primeras. */}
      <div className="mb-6 grid items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        <div className="flex flex-col gap-4 2xl:contents">
          <BusinessInfoCard key={`info-${business.version}`} saved={business} {...props} />
          <OrderRulesCard key={`rules-${business.version}`} saved={business} {...props} />
        </div>
        <div className="2xl:row-span-2">
          <HoursCard key={`hours-${business.hoursVersion}`} saved={snapshot.hours} version={business.hoursVersion} {...props} />
        </div>
        <div className="lg:col-span-2 [&>section]:mb-0">
          <WhatsAppSettings canConnect={canConnect} canManageMessages={canManageMessages} />
        </div>
      </div>

      {/* - lg: avisos a todo el ancho; métodos de pago | zonas + IA.
          - 2xl: avisos | métodos de pago | zonas + IA. */}
      <div className="mb-6 grid items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        <div className="lg:col-span-2 2xl:col-span-1">
          <NoticesCard notices={snapshot.notices} serverEnabled={snapshot.noticesServerEnabled} businessName={business.businessName} {...props} />
        </div>
        <PaymentMethodsCard methods={snapshot.paymentMethods} transfer={business.transfer} version={business.version} {...props} />
        <div className="flex flex-col gap-4 [&>section]:mb-0">
          <ZonesCard
            zones={snapshot.zones}
            mode={{ enabled: business.deliveryZonesEnabled, version: business.version }}
            {...props}
          />
          <AiSettingsCard canConfigure={canConfigureAi} />
        </div>
      </div>

      {users && <UsersCard initialUsers={users} currentUserId={currentUserId} showToast={showToast} />}
      {toastNode}
    </>
  );
}
