import { NextResponse } from "next/server";
import { APP_VERSION, REQUIRED_SCHEMA_VERSION } from "@/lib/config";
import { getSchemaVersion } from "@/lib/db/schema";
import { getRedis, waitForRedis } from "@/lib/redis/client";

export const dynamic = "force-dynamic";

/**
 * Estado del panel para healthchecks y el indicador de la interfaz.
 * Público y sin datos sensibles. 200 si la base responde y el esquema está al día;
 * Redis caído degrada pero no tumba el panel.
 */
export async function GET() {
  let db = false;
  let schemaVersion: string | null = null;
  try {
    schemaVersion = await getSchemaVersion();
    db = true;
  } catch {
    db = false;
  }

  let redis = false;
  try {
    // En el primer pedido tras arrancar, el cliente puede estar conectándose todavía.
    redis = (await waitForRedis()) && (await getRedis().ping()) === "PONG";
  } catch {
    redis = false;
  }

  const schemaOk = schemaVersion !== null && schemaVersion >= REQUIRED_SCHEMA_VERSION;
  const status = !db || !schemaOk ? "down" : redis ? "ok" : "degraded";

  return NextResponse.json(
    {
      status,
      version: APP_VERSION,
      db,
      redis,
      schema: { current: schemaVersion, required: REQUIRED_SCHEMA_VERSION, ok: schemaOk },
    },
    { status: status === "down" ? 503 : 200, headers: { "Cache-Control": "no-store" } },
  );
}
