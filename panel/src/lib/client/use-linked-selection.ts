"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * Selección que se puede abrir desde un enlace (`/pedidos?pedido=ID`, `/chats?c=ID`), también estando ya en la
 * pantalla (p. ej. desde la campanita). Al aplicarla se limpia la URL: así el mismo enlace vuelve a funcionar
 * después de cerrar el panel.
 */
export function useLinkedSelection(linkedId: number | null) {
  const router = useRouter();
  const pathname = usePathname();
  const [selectedId, setSelectedId] = useState<number | null>(linkedId);
  const [applied, setApplied] = useState<number | null>(linkedId);
  if (linkedId !== applied) {
    setApplied(linkedId);
    if (linkedId !== null) setSelectedId(linkedId);
  }
  useEffect(() => {
    if (linkedId !== null) router.replace(pathname, { scroll: false });
  }, [linkedId, pathname, router]);
  return [selectedId, setSelectedId] as const;
}
