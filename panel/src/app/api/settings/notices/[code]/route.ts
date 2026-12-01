import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { saveNoticeTemplate } from "@/lib/services/settings";
import { parseTemplateInput } from "@/lib/validation/settings";

/** Texto y activación de un aviso automático de pedido (`{ body, isEnabled, version }`). */
export const PUT = apiHandler<{ code: string }>({ permission: "settings:write" }, async (request, { session, params }) => {
  const version = await saveNoticeTemplate(params.code, parseTemplateInput(await readJson(request)), session!.user.id);
  return NextResponse.json({ version });
});
