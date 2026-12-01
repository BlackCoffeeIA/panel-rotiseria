import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { archiveProduct, getProduct, updateProduct } from "@/lib/services/catalog";
import { parseProductInput } from "@/lib/validation/catalog";
import { parseRouteId } from "@/lib/validation/fields";

type Params = { id: string };

export const GET = apiHandler<Params>({ permission: "products:read" }, async (_request, { params }) => {
  return NextResponse.json(await getProduct(parseRouteId(params.id)));
});

/** Edición completa (datos, variantes, extras y combo) en una transacción; requiere `version`. */
export const PUT = apiHandler<Params>({ permission: "products:write" }, async (request, { session, params }) => {
  const { version, ...input } = parseProductInput(await readJson(request));
  const newVersion = await updateProduct(parseRouteId(params.id), input, version, session!.user.id);
  return NextResponse.json({ version: newVersion });
});

/** Baja lógica (el producto se conserva para el historial). `?version=N` opcional para control de concurrencia. */
export const DELETE = apiHandler<Params>({ permission: "products:write" }, async (request, { session, params }) => {
  const version = Number(request.nextUrl.searchParams.get("version")) || null;
  await archiveProduct(parseRouteId(params.id), version, session!.user.id);
  return NextResponse.json({ ok: true });
});
