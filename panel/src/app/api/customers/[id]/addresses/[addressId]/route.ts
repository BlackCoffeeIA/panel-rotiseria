import { NextResponse } from "next/server";
import { apiHandler, readJson } from "@/lib/auth/api";
import { removeAddress, updateAddress } from "@/lib/services/customers";
import { parseAddressInput } from "@/lib/validation/customers";
import { parseRouteId } from "@/lib/validation/fields";

type Params = { id: string; addressId: string };

export const PUT = apiHandler<Params>({ permission: "customers:write" }, async (request, { session, params }) => {
  await updateAddress(parseRouteId(params.id), parseRouteId(params.addressId), parseAddressInput(await readJson(request)), session!.user.id);
  return NextResponse.json({ ok: true });
});

export const DELETE = apiHandler<Params>({ permission: "customers:write" }, async (_request, { session, params }) => {
  await removeAddress(parseRouteId(params.id), parseRouteId(params.addressId), session!.user.id);
  return NextResponse.json({ ok: true });
});
