import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { listCustomers } from "@/lib/repositories/customers";
import { createCustomer } from "@/lib/services/customers";
import { parseCustomerInput } from "@/lib/validation/customers";

const PAGE_SIZE = 20;

export const GET = apiHandler({ permission: "customers:read" }, async (request) => {
  const params = request.nextUrl.searchParams;
  const page = Math.max(1, Math.min(10_000, Number(params.get("page")) || 1));
  const result = await listCustomers({ q: params.get("q")?.slice(0, 80) ?? null, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
  return NextResponse.json({ ...result, page, pageSize: PAGE_SIZE });
});

export const POST = apiHandler({ permission: "customers:write" }, async (request, { session }) => {
  const id = await createCustomer(parseCustomerInput(await readJson(request)), session!.user.id);
  return NextResponse.json({ id }, { status: 201 });
});
