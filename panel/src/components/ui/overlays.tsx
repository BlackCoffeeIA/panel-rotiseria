"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";

function useEscape(onClose: () => void, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, active]);
}

/** Panel lateral derecho (detalle/edición). En pantallas chicas ocupa todo el ancho. */
export function Drawer({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Formularios extensos (p. ej. alta de pedido). */
  wide?: boolean;
}) {
  useEscape(onClose, true);
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="Cerrar" className="absolute inset-0 bg-black/50" onClick={onClose} />
      <aside className={`absolute inset-y-0 right-0 flex w-full flex-col ${wide ? "max-w-4xl" : "max-w-xl"} border-l border-border bg-surface shadow-2xl`}>
        <header className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <h2 className="truncate text-lg font-bold">{title}</h2>
          <button type="button" onClick={onClose} className="grid size-11 place-items-center rounded-control text-muted hover:bg-surface-2 hover:text-fg" aria-label="Cerrar panel">
            <Icon name="close" size={20} />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-5">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-3 border-t border-border px-5 py-4">{footer}</footer>}
      </aside>
    </div>
  );
}

export function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  useEscape(onClose, true);
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center p-4" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="Cerrar" className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-card border border-border bg-surface shadow-2xl">
        <header className="flex items-center justify-between border-b border-border px-5 py-4">
          <h2 className="text-lg font-bold">{title}</h2>
          <button type="button" onClick={onClose} className="grid size-11 place-items-center rounded-control text-muted hover:bg-surface-2" aria-label="Cerrar">
            <Icon name="close" size={20} />
          </button>
        </header>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex justify-end gap-3 border-t border-border px-5 py-4">{footer}</footer>}
      </div>
    </div>
  );
}

/** Confirmación obligatoria para acciones irreversibles. */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
  busy,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button onClick={onCancel}>Cancelar</Button>
          <Button variant="danger" onClick={onConfirm} disabled={busy}>
            {busy ? "Procesando…" : confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-sm text-muted">{message}</p>
    </Modal>
  );
}

/** Aviso temporal (feedback visible de acciones). */
export function useToast() {
  const [toast, setToast] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function show(message: string, tone: "success" | "error" = "success") {
    if (timer.current) clearTimeout(timer.current);
    setToast({ message, tone });
    timer.current = setTimeout(() => setToast(null), 4000);
  }

  const node = toast ? (
    <div
      role={toast.tone === "error" ? "alert" : "status"}
      className={`fixed bottom-6 left-1/2 z-[70] flex max-w-[90vw] -translate-x-1/2 items-center gap-2 rounded-control px-4 py-3 text-sm font-medium text-white shadow-2xl ${
        toast.tone === "error" ? "bg-danger" : "bg-success"
      }`}
    >
      <Icon name={toast.tone === "error" ? "alert" : "check-circle"} size={18} />
      {toast.message}
    </div>
  ) : null;

  return { toastNode: node, showToast: show };
}
