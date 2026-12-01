import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { addAddress } from "@/lib/services/customers";
import { parseAddressInput } from "@/lib/validation/customers";
import { parseRouteId } from "@/lib/validation/fields";

export const POST = apiHandler<{ id: string }>({ permission: "customers:write" }, async (request, { session, params }) => {
  const id = await addAddress(parseRouteId(params.id), parseAddressInput(await readJson(request)), session!.user.id);
  return NextResponse.json({ id }, { status: 201 });
});
