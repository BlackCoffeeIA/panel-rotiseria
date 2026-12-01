import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { getCustomer, updateCustomer } from "@/lib/services/customers";
import { parseCustomerInput } from "@/lib/validation/customers";
import { parseRouteId } from "@/lib/validation/fields";

type Params = { id: string };

export const GET = apiHandler<Params>({ permission: "customers:read" }, async (_request, { params }) => {
  return NextResponse.json(await getCustomer(parseRouteId(params.id)));
});

export const PUT = apiHandler<Params>({ permission: "customers:write" }, async (request, { session, params }) => {
  const { version, ...input } = parseCustomerInput(await readJson(request));
  const newVersion = await updateCustomer(parseRouteId(params.id), input, version, session!.user.id);
  return NextResponse.json({ version: newVersion });
});
