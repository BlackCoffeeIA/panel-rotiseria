import { randomInt } from "node:crypto";
import { mkdtemp, readdir } from "node:fs/promises";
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

function request(pathname: string, init: { method?: string; body?: unknown; cookie?: string; form?: FormData } = {}) {
  const headers = new Headers({ origin: ORIGIN, "x-forwarded-for": uniqueIp() });
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  return new NextRequest(`${ORIGIN}${pathname}`, {
    method: init.method ?? "GET",
    headers,
    body: init.form ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
  });
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);

describe.skipIf(!INTEGRATION_ENABLED)("API de catálogo y clientes (integración)", () => {
  let routes: Record<string, Route>;
  let uploadsDir: string;
  const cookies: Record<string, string> = {};
  let categoryId = 0;

  beforeAll(async () => {
    uploadsDir = await mkdtemp(path.join(tmpdir(), "lc-uploads-"));
    process.env.UPLOADS_DIR = uploadsDir;
    const load = async (p: string, method: string) => (await import(p))[method] as Route;
    routes = {
      login: await load("@/app/api/auth/login/route", "POST"),
      listProducts: await load("@/app/api/products/route", "GET"),
      createProduct: await load("@/app/api/products/route", "POST"),
      getProduct: await load("@/app/api/products/[id]/route", "GET"),
      putProduct: await load("@/app/api/products/[id]/route", "PUT"),
      deleteProduct: await load("@/app/api/products/[id]/route", "DELETE"),
      uploadImage: await load("@/app/api/products/[id]/image/route", "POST"),
      getImage: await load("@/app/api/product-images/[file]/route", "GET"),
      listCategories: await load("@/app/api/categories/route", "GET"),
      createCategory: await load("@/app/api/categories/route", "POST"),
      listCustomers: await load("@/app/api/customers/route", "GET"),
      createCustomer: await load("@/app/api/customers/route", "POST"),
    };
    for (const role of ["ADMIN", "ATTENTION", "KITCHEN"] as const) {
      const user = await createTestUser(role);
      const response = await routes.login!(request("/api/auth/login", { method: "POST", body: { username: user.username, password: user.password } }), ctx());
      cookies[role] = (response.headers.get("set-cookie") ?? "").split(";")[0]!;
    }
    const categories = await (await routes.listCategories!(request("/api/categories", { cookie: cookies.ADMIN }), ctx())).json();
    categoryId = categories.items.find((c: { slug: string }) => c.slug === "pizzas").id;
  });

  afterAll(async () => {
    await closeTestDb();
    await getPool().end();
    getRedis().disconnect();
  });

  it("permisos de catálogo: ATTENTION lee y edita; KITCHEN no accede", async () => {
    expect((await routes.listProducts!(request("/api/products", { cookie: cookies.ATTENTION }), ctx())).status).toBe(200);
    expect((await routes.listProducts!(request("/api/products", { cookie: cookies.KITCHEN }), ctx())).status).toBe(403);
    const body = { categoryId, name: `Atención ${randomInt(1e6)}`, basePriceCents: 100 };
    expect((await routes.createProduct!(request("/api/products", { method: "POST", body, cookie: cookies.ATTENTION }), ctx())).status).toBe(201);
    expect((await routes.createProduct!(request("/api/products", { method: "POST", body, cookie: cookies.KITCHEN }), ctx())).status).toBe(403);
    expect((await routes.createCategory!(request("/api/categories", { method: "POST", body: { name: "X" }, cookie: cookies.KITCHEN }), ctx())).status).toBe(403);
    expect((await routes.listProducts!(request("/api/products"), ctx())).status).toBe(401);
  });

  it("permisos de clientes: ATTENTION gestiona; KITCHEN no accede", async () => {
    expect((await routes.listCustomers!(request("/api/customers", { cookie: cookies.KITCHEN }), ctx())).status).toBe(403);
    const created = await routes.createCustomer!(
      request("/api/customers", { method: "POST", body: { fullName: "Cliente API", phone: `11 ${randomInt(2000, 9999)}-${randomInt(1000, 9999)}` }, cookie: cookies.ATTENTION }),
      ctx(),
    );
    expect(created.status).toBe(201);
    const invalid = await routes.createCustomer!(request("/api/customers", { method: "POST", body: { fullName: "", phone: "1" }, cookie: cookies.ATTENTION }), ctx());
    expect(invalid.status).toBe(422);
    expect(Object.keys((await invalid.json()).error.details.fields).sort()).toEqual(["fullName", "phone"]);
  });

  it("CRUD de producto por API con 409 ante versión vieja", async () => {
    const body = { categoryId, name: `Pizza API ${Date.now()}`, basePriceCents: 850000, variants: [{ name: "Grande", priceCents: 1100000 }] };
    const created = await routes.createProduct!(request("/api/products", { method: "POST", body, cookie: cookies.ADMIN }), ctx());
    expect(created.status).toBe(201);
    const { id } = await created.json();

    const detail = await (await routes.getProduct!(request(`/api/products/${id}`, { cookie: cookies.ATTENTION }), ctx({ id: String(id) }))).json();
    expect(detail).toMatchObject({ name: body.name, version: 1, variants: [{ name: "Grande", priceCents: 1100000 }] });

    const put = (version: number) =>
      routes.putProduct!(
        request(`/api/products/${id}`, { method: "PUT", body: { ...body, basePriceCents: 900000, variants: [], version }, cookie: cookies.ADMIN }),
        ctx({ id: String(id) }),
      );
    expect((await put(1)).status).toBe(200);
    const conflict = await put(1);
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error).toMatchObject({ code: "VERSION_CONFLICT", details: { currentVersion: 2 } });

    expect((await routes.getProduct!(request("/api/products/abc", { cookie: cookies.ADMIN }), ctx({ id: "abc" }))).status).toBe(404);
    const removed = await routes.deleteProduct!(request(`/api/products/${id}?version=2`, { method: "DELETE", cookie: cookies.ADMIN }), ctx({ id: String(id) }));
    expect(removed.status).toBe(200);
    expect((await routes.getProduct!(request(`/api/products/${id}`, { cookie: cookies.ADMIN }), ctx({ id: String(id) }))).status).toBe(404);
  });

  it("subida de imágenes: valida contenido, genera el nombre y sirve con permiso", async () => {
    const created = await routes.createProduct!(
      request("/api/products", { method: "POST", body: { categoryId, name: `Con imagen ${Date.now()}`, basePriceCents: 100 }, cookie: cookies.ADMIN }),
      ctx(),
    );
    const { id } = await created.json();
    const upload = (bytes: Uint8Array<ArrayBuffer>, name: string, cookie = cookies.ADMIN) => {
      const form = new FormData();
      form.append("image", new File([bytes], name, { type: "image/png" }));
      return routes.uploadImage!(request(`/api/products/${id}/image`, { method: "POST", form, cookie }), ctx({ id: String(id) }));
    };

    // Un SVG/HTML disfrazado de .png se rechaza por contenido.
    const fake = await upload(new TextEncoder().encode("<svg onload=alert(1)>"), "malo.png");
    expect(fake.status).toBe(415);
    // Demasiado grande.
    const big = await upload(new Uint8Array(2 * 1024 * 1024 + 1).fill(0xff), "grande.jpg");
    expect(big.status).toBe(413);
    // Sin permiso.
    expect((await upload(PNG, "ok.png", cookies.KITCHEN)).status).toBe(403);

    const ok = await upload(PNG, "../../etc/passwd.png");
    expect(ok.status).toBe(201);
    const { imageFile } = await ok.json();
    expect(imageFile).toMatch(/^[a-f0-9]{32}\.png$/);
    expect(await readdir(path.join(uploadsDir, "products"))).toContain(imageFile);

    const served = await routes.getImage!(request(`/api/product-images/${imageFile}`, { cookie: cookies.ATTENTION }), ctx({ file: imageFile }));
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(served.headers.get("cache-control")).toContain("private");
    expect((await routes.getImage!(request(`/api/product-images/${imageFile}`, { cookie: cookies.KITCHEN }), ctx({ file: imageFile }))).status).toBe(403);
    expect((await routes.getImage!(request("/api/product-images/..%2F.env", { cookie: cookies.ADMIN }), ctx({ file: "../.env" }))).status).toBe(404);

    // Reemplazar la imagen borra el archivo anterior (nadie más lo usa).
    const second = await upload(PNG, "otra.png");
    const { imageFile: newFile } = await second.json();
    const files = await readdir(path.join(uploadsDir, "products"));
    expect(files).toContain(newFile);
    expect(files).not.toContain(imageFile);

    // Borrar el producto también borra su imagen (no queda ocupando lugar).
    const removed = await routes.deleteProduct!(request(`/api/products/${id}`, { method: "DELETE", cookie: cookies.ADMIN }), ctx({ id: String(id) }));
    expect(removed.status).toBe(200);
    expect(await readdir(path.join(uploadsDir, "products"))).not.toContain(newFile);
    expect((await testDb().query("SELECT image_file FROM products WHERE id = $1", [id])).rows[0]).toEqual({ image_file: null });
  });
});
