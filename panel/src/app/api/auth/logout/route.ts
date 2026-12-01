import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/auth/api";
import { getSessionCookieName, sessionCookieOptions } from "@/lib/auth/session";
import { logout, validateSessionToken } from "@/lib/services/auth";

// Público para poder limpiar la cookie aunque la sesión ya haya vencido; igual exige Origin válido.
export const POST = apiHandler({ public: true }, async (request) => {
  const token = request.cookies.get(getSessionCookieName())?.value;
  const session = await validateSessionToken(token);
  await logout(token, session?.user.id);

  const response = NextResponse.json({ ok: true });
  response.cookies.set(getSessionCookieName(), "", { ...sessionCookieOptions(new Date(0)), maxAge: 0 });
  return response;
});
