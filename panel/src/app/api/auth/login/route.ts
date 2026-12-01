import { NextResponse } from "next/server";
import { apiHandler, clientIp, readJson } from "@/lib/auth/api";
import { getSessionCookieName, sessionCookieOptions } from "@/lib/auth/session";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { CHANGE_PASSWORD_PATH, safeRedirectPath } from "@/lib/navigation";
import { login } from "@/lib/services/auth";
import { parseLoginInput } from "@/lib/validation/auth";

export const POST = apiHandler({ public: true }, async (request) => {
  const body = await readJson(request);
  const input = parseLoginInput(body);
  const next = typeof (body as { next?: unknown }).next === "string" ? (body as { next: string }).next : null;
  const result = await login(input, {
    ip: clientIp(request),
    userAgent: request.headers.get("user-agent"),
  });

  const response = NextResponse.json({
    user: {
      id: result.user.id,
      name: result.user.displayName,
      role: result.user.role,
      roleLabel: ROLE_LABELS[result.user.role],
      mustChangePassword: result.user.mustChangePassword,
    },
    redirectTo: result.user.mustChangePassword ? CHANGE_PASSWORD_PATH : safeRedirectPath(next, result.user.role),
  });
  response.cookies.set(getSessionCookieName(), result.token, sessionCookieOptions(result.absoluteExpiresAt));
  return response;
});
