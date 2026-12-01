import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/auth/api";
import { duplicateProduct } from "@/lib/services/catalog";
import { parseRouteId } from "@/lib/validation/fields";

export const POST = apiHandler<{ id: string }>({ permission: "products:write" }, async (_request, { session, params }) => {
  const id = await duplicateProduct(parseRouteId(params.id), session!.user.id);
  return NextResponse.json({ id }, { status: 201 });
});
