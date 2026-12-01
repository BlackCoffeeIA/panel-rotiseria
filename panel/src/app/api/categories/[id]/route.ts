import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { archiveCategory, updateCategory } from "@/lib/services/catalog";
import { parseCategoryInput } from "@/lib/validation/catalog";
import { parseRouteId } from "@/lib/validation/fields";

export const PATCH = apiHandler<{ id: string }>({ permission: "products:write" }, async (request, { session, params }) => {
  await updateCategory(parseRouteId(params.id), parseCategoryInput(await readJson(request)), session!.user.id);
  return NextResponse.json({ ok: true });
});

/** Borra la categoría (baja lógica). `?moveTo=<id>`: categoría que recibe sus productos (obligatoria si tiene). */
export const DELETE = apiHandler<{ id: string }>({ permission: "products:write" }, async (request, { session, params }) => {
  const moveTo = request.nextUrl.searchParams.get("moveTo");
  const result = await archiveCategory(parseRouteId(params.id), moveTo ? parseRouteId(moveTo) : null, session!.user.id);
  return NextResponse.json({ ok: true, ...result });
});
