import { NextRequest, NextResponse } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apiHandler } from "@/lib/auth/api";
import { getPool } from "@/lib/db/pool";
import { getRedis } from "@/lib/redis/client";
import { closeTestDb, createTestUser, INTEGRATION_ENABLED, uniqueIp } from "./helpers";

const ORIGIN = "http://localhost:3999";
process.env.PANEL_ORIGIN = ORIGIN;

const ctx = { params: Promise.resolve({}) };

function request(path: string, init: { method?: string; body?: unknown; cookie?: string; origin?: string | null; ip?: string } = {}) {
  const headers = new Headers({ "content-type": "application/json", "x-forwarded-for": init.ip ?? uniqueIp() });
  if (init.origin !== null) headers.set("origin", init.origin ?? ORIGIN);
  if (init.cookie) headers.set("cookie", init.cookie);
  return new NextRequest(`${ORIGIN}${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

describe.skipIf(!INTEGRATION_ENABLED)("endpoints de autenticación (integración)", () => {
  let routes: {
    login: typeof import("@/app/api/auth/login/route").POST;
    logout: typeof import("@/app/api/auth/logout/route").POST;
    me: typeof import("@/app/api/auth/me/route").GET;
    password: typeof import("@/app/api/auth/password/route").POST;
  };

  beforeAll(async () => {
    routes = {
      login: (await import("@/app/api/auth/login/route")).POST,
      logout: (await import("@/app/api/auth/logout/route")).POST,
      me: (await import("@/app/api/auth/me/route")).GET,
      password: (await import("@/app/api/auth/password/route")).POST,
    };
  });

  afterAll(async () => {
    await closeTestDb();
    await getPool().end();
    getRedis().disconnect();
  });

  async function loginAs(role: "ADMIN" | "ATTENTION" | "KITCHEN") {
    const user = await createTestUser(role);
    const response = await routes.login(request("/api/auth/login", { method: "POST", body: { username: user.username, password: user.password } }), ctx);
    const setCookie = response.headers.get("set-cookie") ?? "";
    return { user, response, setCookie, cookie: setCookie.split(";")[0]! };
  }

  it("login fija una cookie HttpOnly, SameSite=Lax y sin el token en el cuerpo", async () => {
    const { response, setCookie } = await loginAs("ADMIN");
    expect(response.status).toBe(200);
    expect(setCookie).toMatch(/^lc_session=[A-Za-z0-9_-]{43};/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=lax/i);
    expect(setCookie).toMatch(/Path=\//);
    expect(setCookie).not.toMatch(/Secure/i); // HTTP en desarrollo; Secure con PANEL_ORIGIN https
    const body = await response.json();
    expect(JSON.stringify(body)).not.toContain(setCookie.split(";")[0]!.split("=")[1]!);
    expect(body).toMatchObject({ user: { role: "ADMIN" }, redirectTo: "/pedidos" });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("KITCHEN es redirigido a Cocina aunque pida otra sección", async () => {
    const user = await createTestUser("KITCHEN");
    const response = await routes.login(
      request("/api/auth/login", { method: "POST", body: { username: user.username, password: user.password, next: "/configuracion" } }),
      ctx,
    );
    expect((await response.json()).redirectTo).toBe("/cocina");
  });

  it("credenciales inválidas → 401 con el formato de error acordado", async () => {
    const response = await routes.login(request("/api/auth/login", { method: "POST", body: { username: "nadie", password: "x" } }), ctx);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: { code: "INVALID_CREDENTIALS", message: "Usuario o contraseña incorrectos." },
    });
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("JSON inválido → 400 y campos faltantes → 422", async () => {
    const bad = new NextRequest(`${ORIGIN}/api/auth/login`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: "{no es json",
    });
    expect((await routes.login(bad, ctx)).status).toBe(400);
    const missing = await routes.login(request("/api/auth/login", { method: "POST", body: {} }), ctx);
    expect(missing.status).toBe(422);
    expect((await missing.json()).error.code).toBe("VALIDATION_ERROR");
  });

  it("mutaciones sin Origin o con Origin ajeno → 403 ORIGIN_MISMATCH", async () => {
    const user = await createTestUser("ADMIN");
    const body = { username: user.username, password: user.password };
    for (const origin of [null, "https://evil.com"]) {
      const response = await routes.login(request("/api/auth/login", { method: "POST", body, origin }), ctx);
      expect(response.status).toBe(403);
      expect((await response.json()).error.code).toBe("ORIGIN_MISMATCH");
    }
  });

  it("demasiados intentos → 429 con Retry-After", async () => {
    const user = await createTestUser("ATTENTION");
    let last: Response | undefined;
    for (let i = 0; i < 6; i++) {
      last = await routes.login(request("/api/auth/login", { method: "POST", body: { username: user.username, password: "mala" } }), ctx);
    }
    expect(last!.status).toBe(429);
    expect(Number(last!.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("/api/auth/me exige sesión (401) y devuelve el usuario con sesión", async () => {
    expect((await routes.me(request("/api/auth/me"), ctx)).status).toBe(401);
    const { cookie, user } = await loginAs("ATTENTION");
    const response = await routes.me(request("/api/auth/me", { cookie }), ctx);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: user.id, role: "ATTENTION", roleLabel: "Atención" });
  });

  it("un endpoint con permiso responde 403 a roles sin permiso", async () => {
    const settingsEndpoint = apiHandler({ permission: "users:manage" }, async () => NextResponse.json({ ok: true }));
    const kitchen = await loginAs("KITCHEN");
    const attention = await loginAs("ATTENTION");
    const admin = await loginAs("ADMIN");
    expect((await settingsEndpoint(request("/x", { cookie: kitchen.cookie }), ctx)).status).toBe(403);
    expect((await settingsEndpoint(request("/x", { cookie: attention.cookie }), ctx)).status).toBe(403);
    expect((await settingsEndpoint(request("/x", { cookie: admin.cookie }), ctx)).status).toBe(200);
    expect((await settingsEndpoint(request("/x"), ctx)).status).toBe(401);
  });

  describe("contraseña provisoria", () => {
    const anyEndpoint = apiHandler({}, async () => NextResponse.json({ ok: true }));

    async function loginPending() {
      const user = await createTestUser("ADMIN", { mustChangePassword: true });
      const response = await routes.login(request("/api/auth/login", { method: "POST", body: { username: user.username, password: user.password } }), ctx);
      return { user, response, cookie: (response.headers.get("set-cookie") ?? "").split(";")[0]! };
    }

    it("el servidor bloquea todo salvo cambiar la contraseña, /me y logout hasta elegir una propia", async () => {
      const { user, response, cookie } = await loginPending();
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ user: { mustChangePassword: true }, redirectTo: "/cambiar-clave" });

      const blocked = await anyEndpoint(request("/x", { cookie }), ctx);
      expect(blocked.status).toBe(403);
      expect((await blocked.json()).error.code).toBe("PASSWORD_CHANGE_REQUIRED");
      const me = await routes.me(request("/api/auth/me", { cookie }), ctx);
      expect(me.status).toBe(200);
      expect((await me.json()).mustChangePassword).toBe(true);

      const newPassword = `mi-clave-propia-${Date.now()}`;
      const changed = await routes.password(request("/api/auth/password", { method: "POST", cookie, body: { currentPassword: user.password, newPassword } }), ctx);
      expect(changed.status).toBe(200);
      expect((await anyEndpoint(request("/x", { cookie }), ctx)).status).toBe(200); // la sesión actual sigue
      const relogin = await routes.login(request("/api/auth/login", { method: "POST", body: { username: user.username, password: newPassword } }), ctx);
      expect((await relogin.json()).redirectTo).toBe("/pedidos");
    });

    it("exige la contraseña actual correcta, una nueva válida y distinta, y cierra las otras sesiones", async () => {
      const user = await createTestUser("ATTENTION");
      const login = async () =>
        ((await routes.login(request("/api/auth/login", { method: "POST", body: { username: user.username, password: user.password } }), ctx)).headers.get("set-cookie") ?? "").split(";")[0]!;
      const cookie = await login();
      const otherDevice = await login();
      const change = (body: unknown) => routes.password(request("/api/auth/password", { method: "POST", cookie, body }), ctx);

      const wrong = await change({ currentPassword: "no-es-esta", newPassword: "una-clave-nueva-larga" });
      expect(wrong.status).toBe(422);
      expect((await wrong.json()).error.details.fields).toHaveProperty("currentPassword");
      expect((await (await change({ currentPassword: user.password, newPassword: "corta" })).json()).error.details.fields).toHaveProperty("newPassword");
      expect((await (await change({ currentPassword: user.password, newPassword: user.password })).json()).error.details.fields).toHaveProperty("newPassword");

      expect((await change({ currentPassword: user.password, newPassword: "una-clave-nueva-larga" })).status).toBe(200);
      expect((await routes.me(request("/api/auth/me", { cookie }), ctx)).status).toBe(200);
      expect((await routes.me(request("/api/auth/me", { cookie: otherDevice }), ctx)).status).toBe(401);
      // Sin Origin propio no se puede cambiar (CSRF).
      expect((await routes.password(request("/api/auth/password", { method: "POST", cookie, origin: "https://evil.com", body: {} }), ctx)).status).toBe(403);
    });

    it("la contraseña actual equivocada cuenta para el límite de intentos", async () => {
      const user = await createTestUser("ATTENTION");
      const response = await routes.login(request("/api/auth/login", { method: "POST", body: { username: user.username, password: user.password } }), ctx);
      const cookie = (response.headers.get("set-cookie") ?? "").split(";")[0]!;
      let last: Response | undefined;
      for (let i = 0; i < 6; i++) {
        last = await routes.password(request("/api/auth/password", { method: "POST", cookie, body: { currentPassword: "mala", newPassword: "una-clave-nueva-larga" } }), ctx);
      }
      expect(last!.status).toBe(429);
    });
  });

  it("logout invalida la sesión y borra la cookie", async () => {
    const { cookie } = await loginAs("ADMIN");
    const response = await routes.logout(request("/api/auth/logout", { method: "POST", cookie }), ctx);
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toMatch(/lc_session=;/);
    expect((await routes.me(request("/api/auth/me", { cookie }), ctx)).status).toBe(401);
  });
});
