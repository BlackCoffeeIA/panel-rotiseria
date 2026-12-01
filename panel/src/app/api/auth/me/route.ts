import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/auth/api";
import { ROLE_LABELS } from "@/lib/auth/permissions";

export const GET = apiHandler({ allowPendingPasswordChange: true }, async (_request, { session }) => {
  const user = session!.user;
  return NextResponse.json({
    id: user.id,
    username: user.username,
    name: user.displayName,
    role: user.role,
    roleLabel: ROLE_LABELS[user.role],
    mustChangePassword: user.mustChangePassword,
  });
});
