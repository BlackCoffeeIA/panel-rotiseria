import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPool } from "@/lib/db/pool";
import { getRedis } from "@/lib/redis/client";
import { closeTestDb, createTestUser, INTEGRATION_ENABLED, testDb, uniqueIp } from "./helpers";

const ORIGIN = "http://localhost:3999";
process.env.PANEL_ORIGIN = ORIGIN;

type Route = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
const ctx = (params: Record<string, string> = {}) => ({ params: Promise.resolve(params) });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);

function request(pathname: string, init: { method?: string; cookie?: string; form?: FormData } = {}) {
  const headers = new Headers({ "x-forwarded-for": uniqueIp(), origin: ORIGIN });
  if (init.cookie) headers.set("cookie", init.cookie);
  return new NextRequest(`${ORIGIN}${pathname}`, { method: init.method ?? "GET", headers, body: init.form });
}

describe.skipIf(!INTEGRATION_ENABLED)("logo del negocio (integración)", () => {
  let routes: Record<string, Route>;
  let uploadsDir: string;
  const cookies: Record<string, string> = {};

  const upload = (bytes: Uint8Array, cookie = cookies.ADMIN) => {
    const form = new FormData();
    form.append("image", new File([new Uint8Array(bytes)], "logo.png", { type: "image/png" }));
    return routes.upload!(request("/api/settings/logo", { method: "POST", cookie, form }), ctx());
  };
  const serve = (file: string) => routes.serve!(request(`/api/branding/logo/${file}`), ctx({ file }));

  beforeAll(async () => {
    uploadsDir = await mkdtemp(path.join(tmpdir(), "panel-uploads-"));
    process.env.UPLOADS_DIR = uploadsDir;
    const load = async (p: string, method: string) => (await import(p))[method] as Route;
    routes = {
      login: await load("@/app/api/auth/login/route", "POST"),
      upload: await load("@/app/api/settings/logo/route", "POST"),
      remove: await load("@/app/api/settings/logo/route", "DELETE"),
      serve: await load("@/app/api/branding/logo/[file]/route", "GET"),
    };
    for (const role of ["ADMIN", "KITCHEN"] as const) {
      const user = await createTestUser(role);
      const headers = new Headers({ "x-forwarded-for": uniqueIp(), origin: ORIGIN, "content-type": "application/json" });
      const response = await routes.login!(new NextRequest(`${ORIGIN}/api/auth/login`, { method: "POST", headers, body: JSON.stringify({ username: user.username, password: user.password }) }), ctx());
      cookies[role] = (response.headers.get("set-cookie") ?? "").split(";")[0]!;
    }
  });

  afterAll(async () => {
    await testDb().query("UPDATE business_settings SET logo_file = NULL");
    await rm(uploadsDir, { recursive: true, force: true });
    await closeTestDb();
    await getPool().end();
    getRedis().disconnect();
  });

  it("sube, sirve en público solo el logo vigente, reemplaza borrando el anterior y vuelve al genérico", async () => {
    expect((await upload(PNG, cookies.KITCHEN)).status).toBe(403);
    expect((await upload(new TextEncoder().encode("<svg onload=alert(1)>"))).status).toBe(415);

    const first = await upload(PNG);
    expect(first.status).toBe(201);
    const { logoFile } = (await first.json()) as { logoFile: string };
    expect(logoFile).toMatch(/^[a-f0-9]{32}\.png$/);

    // Sin sesión: lo necesita la pantalla de login.
    const served = await serve(logoFile);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(served.headers.get("content-security-policy")).toBe("default-src 'none'");
    expect((await serve("0".repeat(32) + ".png")).status).toBe(404);
    expect((await serve("..%2F..%2Fetc%2Fpasswd")).status).toBe(404);

    const second = (await (await upload(PNG)).json()) as { logoFile: string };
    expect((await serve(logoFile)).status).toBe(404); // el anterior ya no se sirve
    expect(await readdir(path.join(uploadsDir, "branding"))).toEqual([second.logoFile]);

    expect((await routes.remove!(request("/api/settings/logo", { method: "DELETE", cookie: cookies.ADMIN }), ctx())).status).toBe(200);
    expect((await testDb().query("SELECT logo_file FROM business_settings")).rows[0].logo_file).toBeNull();
    expect(await readdir(path.join(uploadsDir, "branding"))).toEqual([]);
    const audit = await testDb().query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'settings.logo.update'");
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(3);
  });
});
