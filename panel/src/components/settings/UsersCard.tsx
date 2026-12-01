"use client";

import { useState } from "react";
import { SettingsCard, useSaver, type ShowToast } from "@/components/settings/shared";
import { Button } from "@/components/ui/Button";
import { SelectField, TextField, Toggle } from "@/components/ui/forms";
import { Icon } from "@/components/ui/Icon";
import { ConfirmDialog, Modal } from "@/components/ui/overlays";
import { ROLE_LABELS, ROLES, type Role } from "@/lib/auth/permissions";
import { apiFetch } from "@/lib/client/api";
import { formatDateTime } from "@/lib/format";
import type { UserListItem } from "@/lib/repositories/users";

const ROLE_HELP: Record<Role, string> = {
  ADMIN: "Todo el panel, incluidos usuarios, conexión de WhatsApp y la IA.",
  ATTENTION: "Todo el panel salvo usuarios, conexión de WhatsApp y activar la IA.",
  KITCHEN: "Solo la pantalla de Cocina (sin teléfonos, importes ni chats).",
};

const ROLE_STYLE: Record<Role, string> = {
  ADMIN: "bg-brand/15 text-brand",
  ATTENTION: "bg-status-delivery/15 text-status-delivery",
  KITCHEN: "bg-warning/15 text-warning",
};

const PASSWORD_HINT = "Mínimo 8 caracteres. Pasásela a la persona en mano, no por WhatsApp.";
const TEMPORARY_HINT = "Es provisoria: al entrar, la persona tiene que elegir una propia.";

function PasswordFields({ password, confirm, onPassword, onConfirm, error }: { password: string; confirm: string; onPassword: (v: string) => void; onConfirm: (v: string) => void; error?: string }) {
  return (
    <>
      <TextField label="Contraseña" type="password" autoComplete="new-password" value={password} onChange={(e) => onPassword(e.target.value)} error={error} hint={PASSWORD_HINT} />
      <TextField
        label="Repetí la contraseña"
        type="password"
        autoComplete="new-password"
        value={confirm}
        onChange={(e) => onConfirm(e.target.value)}
        error={confirm && confirm !== password ? "Las contraseñas no coinciden." : undefined}
      />
    </>
  );
}

function UserDialog({ user, isSelf, onClose, showToast, reload }: { user: UserListItem | null; isSelf: boolean; onClose: () => void; showToast: ShowToast; reload: () => Promise<void> }) {
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [role, setRole] = useState<Role>(user?.role ?? "ATTENTION");
  const [isActive, setIsActive] = useState(user?.isActive ?? true);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const { save, saving, errors } = useSaver(showToast, reload);

  async function submit() {
    const ok = user
      ? await save(`/api/users/${user.id}`, "PUT", { displayName, role, isActive, version: user.version }, "Usuario guardado.")
      : await save("/api/users", "POST", { username, displayName, role, password }, "Usuario creado.");
    if (ok) onClose();
  }

  return (
    <Modal
      title={user ? `Editar a ${user.displayName}` : "Nuevo usuario"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={() => void submit()} disabled={saving || (!user && password !== confirm)}>
            {saving ? "Guardando…" : "Guardar"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {user ? (
          <p className="text-sm text-muted">
            Usuario: <span className="font-semibold text-fg">{user.username}</span>
          </p>
        ) : (
          <TextField label="Usuario (para entrar)" value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoComplete="off" error={errors.username} hint="Minúsculas, números, punto o guion. Ej.: mostrador" />
        )}
        <TextField label="Nombre visible" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={80} error={errors.displayName} />
        <SelectField label="Rol" value={role} onChange={(e) => setRole(e.target.value as Role)} disabled={isSelf} error={errors.role}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </SelectField>
        <p className="-mt-2 text-xs text-subtle">{isSelf ? "No podés cambiar tu propio rol." : ROLE_HELP[role]}</p>
        {user ? (
          <>
            <Toggle label="Usuario activo" description={isSelf ? "No podés desactivar tu propio usuario." : "Desactivado no puede entrar y se cierran sus sesiones."} checked={isActive} onChange={setIsActive} disabled={isSelf} />
            {errors.isActive && <p className="text-xs text-danger">{errors.isActive}</p>}
          </>
        ) : (
          <>
            <PasswordFields password={password} confirm={confirm} onPassword={setPassword} onConfirm={setConfirm} error={errors.password} />
            <p className="text-sm text-muted">{TEMPORARY_HINT}</p>
          </>
        )}
      </div>
    </Modal>
  );
}

function PasswordDialog({ user, isSelf, onClose, showToast, reload }: { user: UserListItem; isSelf: boolean; onClose: () => void; showToast: ShowToast; reload: () => Promise<void> }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const { save, saving, errors } = useSaver(showToast, reload);
  async function submit() {
    const ok = await save(`/api/users/${user.id}/password`, "POST", { password }, isSelf ? "Contraseña cambiada. Se cerraron tus otras sesiones." : "Contraseña provisoria guardada. Se cerraron sus sesiones abiertas.");
    if (ok) onClose();
  }
  return (
    <Modal
      title={`Nueva contraseña para ${user.displayName}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={() => void submit()} disabled={saving || !password || password !== confirm}>
            {saving ? "Guardando…" : "Cambiar contraseña"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <PasswordFields password={password} confirm={confirm} onPassword={setPassword} onConfirm={setConfirm} error={errors.password} />
        {!isSelf && <p className="text-sm text-muted">{TEMPORARY_HINT}</p>}
      </div>
    </Modal>
  );
}

/** Usuarios del panel (solo ADMIN). Borrar es una baja lógica: el historial conserva su nombre. */
export function UsersCard({ initialUsers, currentUserId, showToast }: { initialUsers: UserListItem[]; currentUserId: number; showToast: ShowToast }) {
  const [users, setUsers] = useState(initialUsers);
  const [editing, setEditing] = useState<UserListItem | "new" | null>(null);
  const [passwordFor, setPasswordFor] = useState<UserListItem | null>(null);
  const [deleting, setDeleting] = useState<UserListItem | null>(null);
  const [busy, setBusy] = useState(false);

  async function reload() {
    const result = await apiFetch<{ items: UserListItem[] }>("/api/users");
    if (result.ok) setUsers(result.data.items);
  }

  async function remove(user: UserListItem) {
    setBusy(true);
    const result = await apiFetch(`/api/users/${user.id}?version=${user.version}`, { method: "DELETE" });
    setBusy(false);
    setDeleting(null);
    if (!result.ok) {
      showToast(result.error.message, "error");
      if (result.status === 409) await reload();
      return;
    }
    showToast(`Usuario "${user.displayName}" borrado.`);
    await reload();
  }

  const iconButton = (label: string, icon: "edit" | "lock" | "trash", onClick: () => void, danger = false) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`grid size-11 place-items-center rounded-control text-muted ${danger ? "hover:bg-danger/15 hover:text-danger" : "hover:bg-surface-2 hover:text-fg"}`}
    >
      <Icon name={icon} size={18} />
    </button>
  );

  return (
    <SettingsCard
      id="usuarios"
      icon="customers"
      title="Usuarios del sistema"
      action={
        <Button variant="primary" icon="plus" onClick={() => setEditing("new")}>
          Nuevo usuario
        </Button>
      }
    >
      <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-subtle">
                <th className="pb-2 font-medium">Nombre</th>
                <th className="pb-2 font-medium">Usuario</th>
                <th className="pb-2 font-medium">Rol</th>
                <th className="pb-2 font-medium">Estado</th>
                <th className="pb-2 font-medium">Último acceso</th>
                <th className="pb-2 text-right font-medium">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} className={`border-t border-border/60 ${user.isActive ? "" : "text-muted"}`}>
                  <td className="py-1.5 font-medium">
                    {user.displayName}
                    {user.id === currentUserId && <span className="ml-2 text-xs text-subtle">(vos)</span>}
                  </td>
                  <td className="py-1.5">{user.username}</td>
                  <td className="py-1.5">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${ROLE_STYLE[user.role]}`}>{ROLE_LABELS[user.role]}</span>
                  </td>
                  <td className="py-1.5">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${user.isActive ? "bg-success/15 text-success" : "bg-surface-3 text-muted"}`}>
                      {user.isActive ? "Activo" : "Inactivo"}
                    </span>
                    {user.isActive && user.mustChangePassword && (
                      <span className="ml-1.5 rounded-full bg-warning/15 px-2.5 py-0.5 text-xs font-semibold text-warning" title={TEMPORARY_HINT}>
                        Clave provisoria
                      </span>
                    )}
                  </td>
                  <td className="tabular py-1.5">{user.lastLoginAt ? formatDateTime(user.lastLoginAt) : "Nunca"}</td>
                  <td className="py-1.5">
                    <div className="flex justify-end">
                      {iconButton(`Editar a ${user.displayName}`, "edit", () => setEditing(user))}
                      {iconButton(`Cambiar contraseña de ${user.displayName}`, "lock", () => setPasswordFor(user))}
                      {/* No se puede borrar el propio usuario (el servidor también lo impide). */}
                      {user.id === currentUserId ? (
                        <span className="size-11" aria-hidden="true" />
                      ) : (
                        iconButton(`Borrar a ${user.displayName}`, "trash", () => setDeleting(user), true)
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
      </div>
      {editing && (
        <UserDialog user={editing === "new" ? null : editing} isSelf={editing !== "new" && editing.id === currentUserId} onClose={() => setEditing(null)} showToast={showToast} reload={reload} />
      )}
      {deleting && (
        <ConfirmDialog
          title="Borrar usuario"
          message={`¿Borrar a ${deleting.displayName} (${deleting.username})? No va a poder entrar más y se cierran sus sesiones. El historial sigue mostrando lo que hizo.`}
          confirmLabel="Borrar"
          busy={busy}
          onConfirm={() => remove(deleting)}
          onCancel={() => setDeleting(null)}
        />
      )}
      {passwordFor && <PasswordDialog user={passwordFor} isSelf={passwordFor.id === currentUserId} onClose={() => setPasswordFor(null)} showToast={showToast} reload={reload} />}
    </SettingsCard>
  );
}
