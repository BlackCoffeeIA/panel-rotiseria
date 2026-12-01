import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { listProducts } from "@/lib/repositories/catalog";
import { createProduct } from "@/lib/services/catalog";
import { parseProductInput } from "@/lib/validation/catalog";

export const GET = apiHandler({ permission: "products:read" }, async (request) => {
  const params = request.nextUrl.searchParams;
  const categoryId = Number(params.get("categoryId")) || null;
  const q = params.get("q")?.slice(0, 80) || null;
  return NextResponse.json({ items: await listProducts({ categoryId, q }) });
});

export const POST = apiHandler({ permission: "products:write" }, async (request, { session }) => {
  const id = await createProduct(parseProductInput(await readJson(request)), session!.user.id);
  return NextResponse.json({ id }, { status: 201 });
});
