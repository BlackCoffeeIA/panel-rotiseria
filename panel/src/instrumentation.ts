/**
 * Arranque del servidor (Next `instrumentation`). Solo en Node: en una instalación nueva crea el primer administrador
 * con contraseña provisoria (ver lib/services/first-admin.ts). Si la base todavía no está lista o le faltan
 * migraciones, reintenta en segundo plano sin frenar el arranque del panel.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { createFirstAdminIfNoUsers, firstAdminBanner } = await import("@/lib/services/first-admin");

  let delayMs = 2_000;
  const attempt = async () => {
    try {
      const admin = await createFirstAdminIfNoUsers();
      if (admin) console.log(firstAdminBanner(admin));
    } catch (error) {
      console.warn(`[primer-admin] reintento en ${delayMs / 1000} s: ${error instanceof Error ? error.message : "error desconocido"}`);
      setTimeout(attempt, delayMs).unref();
      delayMs = Math.min(delayMs * 2, 60_000);
    }
  };
  void attempt();
}
