import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { homePathFor } from "@/lib/navigation";

export const dynamic = "force-dynamic";

/** Raíz: lleva a la pantalla inicial del rol (KITCHEN → Cocina; el resto → Pedidos). */
export default async function HomePage() {
  const session = await requireSession();
  redirect(homePathFor(session.user.role));
}
