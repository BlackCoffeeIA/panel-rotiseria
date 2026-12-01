import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { listCategories } from "@/lib/repositories/catalog";
import { createCategory } from "@/lib/services/catalog";
import { parseCategoryInput } from "@/lib/validation/catalog";

export const GET = apiHandler({ permission: "products:read" }, async () => {
  return NextResponse.json({ items: await listCategories() });
});

export const POST = apiHandler({ permission: "products:write" }, async (request, { session }) => {
  const id = await createCategory(parseCategoryInput(await readJson(request)), session!.user.id);
  return NextResponse.json({ id }, { status: 201 });
});
