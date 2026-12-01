import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPool } from "@/lib/db/pool";
import { getRedis } from "@/lib/redis/client";
import { deleteUser, updateUser } from "@/lib/services/users";
import { closeTestDb, createTestUser, INTEGRATION_ENABLED, testDb, uniqueIp } from "./helpers";

const ORIGIN = "http://localhost:3999";
process.env.PANEL_ORIGIN = ORIGIN;

type Route = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
const ctx = (params: Record<string, string> = {}) => ({ params: Promise.resolve(params) });
const hex = () => randomBytes(4).toString("hex");

function request(pathname: string, init: { method?: string; body?: unknown; cookie?: string } = {}) {
  const headers = new Headers({ "x-forwarded-for": uniqueIp(), origin: ORIGIN });
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  return new NextRequest(`${ORIGIN}${pathname}`, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
}

describe.skipIf(!INTEGRATION_ENABLED)("Configuración editable y usuarios (integración)", () => {
  let routes: Record<string, Route>;
  const cookies: Record<string, string> = {};
  const users: Record<string, { id: number; username: string; password: string }> = {};
  let original: { business: unknown; hours: unknown[]; payments: unknown[]; notices: unknown[] };

  const call = async (name: string, init: { method?: string; body?: unknown; role?: string; params?: Record<string, string> } = {}) => {
    const response = await routes[name]!(request(`/test/${name}`, { method: init.method, body: init.body, cookie: cookies[init.role ?? "ADMIN"] }), ctx(init.params));
    return { status: response.status, body: await response.json() };
  };
  const snapshot = async (role = "ADMIN") => (await call("settings", { role })).body;
  const loginAs = async (username: string, password: string) => {
    const response = await routes.login!(request("/api/auth/login", { method: "POST", body: { username, password } }), ctx());
    const body = (await response.json()) as { redirectTo?: string };
    return { status: response.status, cookie: (response.headers.get("set-cookie") ?? "").split(";")[0]!, redirectTo: body.redirectTo };
  };

  beforeAll(async () => {
    const load = async (p: string, method: string) => (await import(p))[method] as Route;
    routes = {
      login: await load("@/app/api/auth/login/route", "POST"),
      me: await load("@/app/api/auth/me/route", "GET"),
      settings: await load("@/app/api/settings/route", "GET"),
      business: await load("@/app/api/settings/business/route", "PUT"),
      hours: await load("@/app/api/settings/hours/route", "PUT"),
      payment: await load("@/app/api/settings/payment-methods/[code]/route", "PATCH"),
      zoneCreate: await load("@/app/api/settings/zones/route", "POST"),
      zoneUpdate: await load("@/app/api/settings/zones/[id]/route", "PUT"),
      notice: await load("@/app/api/settings/notices/[code]/route", "PUT"),
      usersList: await load("@/app/api/users/route", "GET"),
      userCreate: await load("@/app/api/users/route", "POST"),
      userUpdate: await load("@/app/api/users/[id]/route", "PUT"),
      userDelete: await load("@/app/api/users/[id]/route", "DELETE"),
      deliveryMode: await load("@/app/api/settings/delivery-mode/route", "PUT"),
      transfer: await load("@/app/api/settings/transfer/route", "PUT"),
      userPassword: await load("@/app/api/users/[id]/password/route", "POST"),
    };
    for (const role of ["ADMIN", "ATTENTION", "KITCHEN"] as const) {
      const user = await createTestUser(role);
      users[role] = user;
      cookies[role] = (await loginAs(user.username, user.password)).cookie;
    }
    const db = testDb();
    original = {
      business: (
        await db.query(
          "SELECT business_name, address, phone, description, min_order_cents, prep_time_minutes, delivery_time_minutes, pickup_enabled, delivery_enabled, delivery_zones_enabled, transfer_alias, transfer_cbu, transfer_holder, transfer_bank, transfer_note FROM business_settings",
        )
      ).rows[0],
      hours: (await db.query("SELECT day_of_week, opens_at, closes_at, is_active FROM business_hours")).rows,
      payments: (await db.query("SELECT code, is_enabled FROM payment_methods")).rows,
      notices: (await db.query("SELECT code, body, is_enabled FROM message_templates")).rows,
    };
  });

  afterAll(async () => {
    // Deja la configuración global como estaba (otros tests la usan).
    const db = testDb();
    const b = original.business as Record<string, unknown>;
    await db.query(
      `UPDATE business_settings SET business_name = $1, address = $2, phone = $3, description = $4, min_order_cents = $5,
              prep_time_minutes = $6, delivery_time_minutes = $7, pickup_enabled = $8, delivery_enabled = $9,
              delivery_zones_enabled = $10, transfer_alias = $11, transfer_cbu = $12, transfer_holder = $13, transfer_bank = $14, transfer_note = $15`,
      [
        b.business_name, b.address, b.phone, b.description, b.min_order_cents, b.prep_time_minutes, b.delivery_time_minutes, b.pickup_enabled,
        b.delivery_enabled, b.delivery_zones_enabled, b.transfer_alias, b.transfer_cbu, b.transfer_holder, b.transfer_bank, b.transfer_note,
      ],
    );
    await db.query("DELETE FROM business_hours");
    for (const h of original.hours as Record<string, unknown>[]) {
      await db.query("INSERT INTO business_hours (day_of_week, opens_at, closes_at, is_active) VALUES ($1, $2, $3, $4)", [h.day_of_week, h.opens_at, h.closes_at, h.is_active]);
    }
    for (const p of original.payments as Record<string, unknown>[]) await db.query("UPDATE payment_methods SET is_enabled = $2 WHERE code = $1", [p.code, p.is_enabled]);
    for (const t of original.notices as Record<string, unknown>[]) await db.query("UPDATE message_templates SET body = $2, is_enabled = $3 WHERE code = $1", [t.code, t.body, t.is_enabled]);
    await closeTestDb();
    await getPool().end();
    getRedis().disconnect();
  });

  describe("permisos en cada endpoint", () => {
    it("Cocina no ve ni edita la configuración; Atención edita la configuración pero no los usuarios", async () => {
      expect((await call("settings", { role: "KITCHEN" })).status).toBe(403);
      expect((await call("business", { role: "KITCHEN", method: "PUT", body: {} })).status).toBe(403);
      expect((await call("settings", { role: "ATTENTION" })).status).toBe(200);
      expect((await call("usersList", { role: "ATTENTION" })).status).toBe(403);
      expect((await call("userCreate", { role: "ATTENTION", method: "POST", body: {} })).status).toBe(403);
      expect((await call("userPassword", { role: "ATTENTION", method: "POST", body: { password: "x".repeat(12) }, params: { id: String(users.ADMIN!.id) } })).status).toBe(403);
    });

    it("sin sesión → 401", async () => {
      const response = await routes.settings!(request("/api/settings"), ctx());
      expect(response.status).toBe(401);
    });
  });

  describe("datos del negocio y reglas de pedidos", () => {
    it("guarda con la versión, suma uno y la rechaza vieja (409); el snapshot no incluye datos de otros módulos", async () => {
      const { business } = await snapshot();
      const input = { ...business, businessName: `Rotisería ${hex()}`, minOrderCents: 500000, prepTimeMinutes: 30 };
      const saved = await call("business", { method: "PUT", body: input, role: "ATTENTION" });
      expect(saved).toEqual({ status: 200, body: { version: business.version + 1 } });
      expect((await snapshot()).business).toMatchObject({ businessName: input.businessName, minOrderCents: 500000, prepTimeMinutes: 30 });

      const stale = await call("business", { method: "PUT", body: { ...input, businessName: "Pisado" } });
      expect(stale.status).toBe(409);
      expect(stale.body.error).toMatchObject({ code: "VERSION_CONFLICT", details: { currentVersion: business.version + 1 } });
      expect((await snapshot()).business.businessName).toBe(input.businessName);

      const audit = await testDb().query("SELECT 1 FROM audit_log WHERE action = 'settings.business.update' AND actor_user_id = $1", [users.ATTENTION!.id]);
      expect(audit.rowCount).toBe(1);
    });

    it("valida: nombre obligatorio, tiempos razonables y al menos retiro o delivery", async () => {
      const { business } = await snapshot();
      const bad = await call("business", { method: "PUT", body: { ...business, businessName: " ", prepTimeMinutes: 0, pickupEnabled: false, deliveryEnabled: false } });
      expect(bad.status).toBe(422);
      expect(Object.keys(bad.body.error.details.fields).sort()).toEqual(["businessName", "deliveryEnabled", "prepTimeMinutes"]);
    });
  });

  describe("horarios", () => {
    it("reemplaza la semana (con turnos partidos y que pasan la medianoche) y controla la versión", async () => {
      const { business } = await snapshot();
      const hours = [
        { dayOfWeek: 1, opensAt: "12:00", closesAt: "15:00", isActive: true },
        { dayOfWeek: 1, opensAt: "19:00", closesAt: "00:00", isActive: true },
        { dayOfWeek: 5, opensAt: "19:00", closesAt: "01:00", isActive: true },
        { dayOfWeek: 2, opensAt: "19:00", closesAt: "23:00", isActive: false },
      ];
      const saved = await call("hours", { method: "PUT", body: { hours, version: business.hoursVersion } });
      expect(saved).toEqual({ status: 200, body: { version: business.hoursVersion + 1 } });
      const after = await snapshot();
      expect(after.hours).toHaveLength(4);
      expect(after.hours[0]).toEqual({ dayOfWeek: 1, opensAt: "12:00", closesAt: "15:00", isActive: true });
      // Guardar los horarios no cambia la versión de los datos del negocio (son tarjetas separadas).
      expect(after.business.version).toBe(business.version);
      expect((await call("hours", { method: "PUT", body: { hours, version: business.hoursVersion } })).status).toBe(409);
    });

    it("rechaza turnos superpuestos o mal escritos sin tocar lo guardado", async () => {
      const before = await snapshot();
      const overlap = await call("hours", {
        method: "PUT",
        body: { hours: [{ dayOfWeek: 1, opensAt: "12:00", closesAt: "16:00" }, { dayOfWeek: 1, opensAt: "15:00", closesAt: "20:00" }], version: before.business.hoursVersion },
      });
      expect(overlap.status).toBe(422);
      expect(overlap.body.error.details.fields.hours).toMatch(/superponen/);
      const malformed = await call("hours", { method: "PUT", body: { hours: [{ dayOfWeek: 9, opensAt: "25:00", closesAt: "x" }], version: before.business.hoursVersion } });
      expect(malformed.status).toBe(422);
      expect((await snapshot()).hours).toEqual(before.hours);
    });
  });

  describe("medios de pago, zonas y avisos", () => {
    it("medios de pago: se habilitan y deshabilitan, pero siempre queda al menos uno", async () => {
      const methods = (await snapshot()).paymentMethods as { code: string; isEnabled: boolean }[];
      for (const m of methods.filter((m) => m.code !== "CASH")) {
        expect((await call("payment", { method: "PATCH", body: { isEnabled: false }, params: { code: m.code } })).status).toBe(200);
      }
      expect((await call("payment", { method: "PATCH", body: { isEnabled: true }, params: { code: "CASH" } })).status).toBe(200);
      const last = await call("payment", { method: "PATCH", body: { isEnabled: false }, params: { code: "CASH" } });
      expect(last.status).toBe(422);
      expect((await call("payment", { method: "PATCH", body: { isEnabled: true }, params: { code: "NO_EXISTE" } })).status).toBe(404);
    });

    it("solo se ofrecen efectivo y transferencia (Mercado Pago y Tarjeta quedan apagados)", async () => {
      expect((await snapshot()).paymentMethods.map((m: { code: string }) => m.code)).toEqual(["CASH", "TRANSFER"]);
      expect((await call("payment", { method: "PATCH", body: { isEnabled: true }, params: { code: "MERCADO_PAGO" } })).status).toBe(404);
    });

    it("datos para transferencia: se validan, se guardan con la versión del negocio y quedan auditados", async () => {
      const before = (await snapshot()).business;
      const bad = await call("transfer", { method: "PUT", body: { alias: "a b", cbu: "123", holder: "", bank: "", note: "", version: before.version } });
      expect(bad.status).toBe(422);
      expect(Object.keys(bad.body.error.details.fields).sort()).toEqual(["alias", "cbu", "holder"]);
      const body = { alias: "rotiseria.demo", cbu: "0000 0031 0001 2345 6789 01", holder: "Juan Pérez", bank: "Mercado Pago", note: "Mandanos el comprobante", version: before.version };
      expect((await call("transfer", { method: "PUT", body, role: "KITCHEN" })).status).toBe(403);
      const saved = await call("transfer", { method: "PUT", body, role: "ATTENTION" });
      expect(saved).toEqual({ status: 200, body: { version: before.version + 1 } });
      // El CBU se guarda solo con los números.
      expect((await snapshot()).business.transfer).toEqual({ alias: "rotiseria.demo", cbu: "0000003100012345678901", holder: "Juan Pérez", bank: "Mercado Pago", note: "Mandanos el comprobante" });
      expect((await call("transfer", { method: "PUT", body })).status).toBe(409);
      const audit = await testDb().query("SELECT 1 FROM audit_log WHERE action = 'settings.transfer.update' AND actor_user_id = $1", [users.ATTENTION!.id]);
      expect(audit.rowCount).toBe(1);
    });

    it("zonas: alta, edición con versión, nombre único y sin borrado", async () => {
      const name = `Zona ${hex()}`;
      const created = await call("zoneCreate", { method: "POST", body: { name, feeCents: 150000, estimatedMinutes: 30 } });
      expect(created.status).toBe(201);
      const id = String(created.body.id);
      const zone = (await snapshot()).zones.find((z: { id: number }) => z.id === created.body.id);
      expect(zone).toMatchObject({ name, feeCents: 150000, isActive: true, version: 1 });

      const edited = await call("zoneUpdate", { method: "PUT", params: { id }, body: { ...zone, feeCents: 200000, isActive: false } });
      expect(edited).toEqual({ status: 200, body: { version: 2 } });
      expect((await call("zoneUpdate", { method: "PUT", params: { id }, body: { ...zone, feeCents: 1 } })).status).toBe(409);
      expect((await call("zoneCreate", { method: "POST", body: { name: name.toUpperCase(), feeCents: 0, estimatedMinutes: 10 } })).status).toBe(409);
      // El rol de la aplicación no puede borrar zonas.
      await expect(getPool().query("DELETE FROM delivery_zones WHERE id = $1", [created.body.id])).rejects.toThrow(/permission denied/);
    });

    it("interruptor de zonas: se guarda con la versión del negocio y Cocina no lo puede cambiar", async () => {
      const before = (await snapshot()).business;
      expect(before).toMatchObject({ deliveryZonesEnabled: true });
      const body = { deliveryZonesEnabled: false, version: before.version };
      expect((await call("deliveryMode", { method: "PUT", body, role: "KITCHEN" })).status).toBe(403);
      const saved = await call("deliveryMode", { method: "PUT", body, role: "ATTENTION" });
      expect(saved).toEqual({ status: 200, body: { version: before.version + 1 } });
      expect((await snapshot()).business).toMatchObject({ deliveryZonesEnabled: false });
      // La misma versión ya no sirve, tampoco para los datos del negocio (comparten fila).
      expect((await call("deliveryMode", { method: "PUT", body })).status).toBe(409);
      const back = await call("deliveryMode", { method: "PUT", body: { deliveryZonesEnabled: true, version: saved.body.version } });
      expect(back.status).toBe(200);
    });

    it("avisos: por defecto solo 'salió a reparto'; texto y activación editables; variables desconocidas rechazadas", async () => {
      const { notices, noticesServerEnabled } = await snapshot();
      // Refleja WHATSAPP_NOTIFICATIONS_ENABLED del entorno (no se fija acá).
      expect(typeof noticesServerEnabled).toBe("boolean");
      expect(notices.map((n: { code: string; isEnabled: boolean }) => [n.code, n.isEnabled])).toEqual([
        ["ORDER_CONFIRMED", false],
        ["ORDER_READY_PICKUP", false],
        ["ORDER_OUT_FOR_DELIVERY", true],
      ]);
      const ready = notices[1];
      const saved = await call("notice", { method: "PUT", params: { code: ready.code }, body: { body: "¡{nombre}, tu pedido #{pedido} está listo!", isEnabled: true, version: ready.version } });
      expect(saved.status).toBe(200);
      const unknown = await call("notice", { method: "PUT", params: { code: ready.code }, body: { body: "Hola {cliente}", isEnabled: true, version: saved.body.version } });
      expect(unknown.status).toBe(422);
      expect(unknown.body.error.details.fields.body).toMatch(/\{cliente\}/);
      // Solo los avisos de pedidos se editan acá.
      expect((await call("notice", { method: "PUT", params: { code: "WELCOME" }, body: { body: "Hola", isEnabled: true, version: 1 } })).status).toBe(404);
    });
  });

  describe("usuarios (solo administrador)", () => {
    it("lista sin contraseñas, alta con usuario único y la persona nueva puede entrar", async () => {
      const list = await call("usersList");
      expect(list.status).toBe(200);
      expect(JSON.stringify(list.body)).not.toMatch(/argon2|"password"|password_?hash/i);
      const username = `mostrador_${hex()}`;
      const password = `clave-nueva-${hex()}`;
      const created = await call("userCreate", { method: "POST", body: { username: ` ${username.toUpperCase()} `, displayName: "Mostrador", role: "ATTENTION", password } });
      expect(created.status).toBe(201);
      const first = await loginAs(username, password);
      expect(first.status).toBe(200);
      // La contraseña que eligió el ADMIN es provisoria: la persona tiene que cambiarla al entrar.
      expect(first.redirectTo).toBe("/cambiar-clave");
      expect((await call("usersList")).body.items.find((u: { id: number }) => u.id === created.body.id).mustChangePassword).toBe(true);
      expect((await call("userCreate", { method: "POST", body: { username, displayName: "Otro", role: "ATTENTION", password } })).status).toBe(409);
      const weak = await call("userCreate", { method: "POST", body: { username: `x_${hex()}`, displayName: "X", role: "ADMIN", password: "corta" } });
      expect(weak.body.error.details.fields).toHaveProperty("password");
      const audit = await testDb().query<{ after_data: unknown }>("SELECT after_data FROM audit_log WHERE action = 'user.create' AND entity_id = $1", [String(created.body.id)]);
      expect(JSON.stringify(audit.rows[0]!.after_data)).not.toContain(password);
    });

    it("desactivar cierra sus sesiones y le impide entrar; el cambio de rol rige en la próxima petición", async () => {
      const user = await createTestUser("ATTENTION");
      const session = await loginAs(user.username, user.password);
      const row = (await call("usersList")).body.items.find((u: { id: number }) => u.id === user.id);

      const promoted = await call("userUpdate", { method: "PUT", params: { id: String(user.id) }, body: { displayName: row.displayName, role: "ADMIN", isActive: true, version: row.version } });
      expect(promoted.status).toBe(200);
      const me = await routes.me!(request("/api/auth/me", { cookie: session.cookie }), ctx());
      expect((await me.json()).role).toBe("ADMIN");

      const off = await call("userUpdate", { method: "PUT", params: { id: String(user.id) }, body: { displayName: row.displayName, role: "ADMIN", isActive: false, version: promoted.body.version } });
      expect(off.status).toBe(200);
      expect((await routes.me!(request("/api/auth/me", { cookie: session.cookie }), ctx())).status).toBe(401);
      expect((await loginAs(user.username, user.password)).status).toBe(401);
      // Versión vieja → conflicto.
      expect((await call("userUpdate", { method: "PUT", params: { id: String(user.id) }, body: { displayName: "X", role: "ADMIN", isActive: true, version: row.version } })).status).toBe(409);
    });

    it("nadie se cambia el rol ni se desactiva a sí mismo, y siempre queda un administrador activo", async () => {
      const self = (await call("usersList")).body.items.find((u: { id: number }) => u.id === users.ADMIN!.id);
      const base = { displayName: self.displayName, version: self.version };
      expect((await call("userUpdate", { method: "PUT", params: { id: String(self.id) }, body: { ...base, role: "ATTENTION", isActive: true } })).body.error.details.fields).toHaveProperty("role");
      expect((await call("userUpdate", { method: "PUT", params: { id: String(self.id) }, body: { ...base, role: "ADMIN", isActive: false } })).body.error.details.fields).toHaveProperty("isActive");

      // Dos administradores que se desactivan entre sí a la vez: cuando llega el segundo cambio, el que lo pide ya fue
      // desactivado y el destino es el último administrador activo → se rechaza.
      const others = await testDb().query<{ id: string }>("UPDATE users SET is_active = false WHERE role = 'ADMIN' AND is_active AND id <> $1 RETURNING id", [self.id]);
      try {
        const formerAdmin = Number(others.rows[0]?.id ?? (await createTestUser("ADMIN", { active: false })).id);
        await expect(
          updateUser(self.id, { displayName: self.displayName, role: "ATTENTION", isActive: true, version: self.version }, { userId: formerAdmin, sessionId: "x" }),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR", details: { fields: { role: "Tiene que quedar al menos un administrador activo." } } });
      } finally {
        await testDb().query("UPDATE users SET is_active = true WHERE id = ANY($1::bigint[])", [others.rows.map((r) => r.id)]);
      }
    });

    it("borrar usuario: deja de figurar, no entra más, el nombre queda libre y la auditoría lo conserva", async () => {
      const user = await createTestUser("ATTENTION");
      const session = await loginAs(user.username, user.password);
      const remove = (id: number, role = "ADMIN", query = "") =>
        routes.userDelete!(request(`/api/users/${id}${query}`, { method: "DELETE", cookie: cookies[role] }), ctx({ id: String(id) }));

      expect((await remove(user.id, "ATTENTION")).status).toBe(403);
      expect((await remove(user.id, "ADMIN", "?version=999")).status).toBe(409);
      expect((await remove(user.id)).status).toBe(200);
      expect((await call("usersList")).body.items.some((u: { id: number }) => u.id === user.id)).toBe(false);
      expect((await routes.me!(request("/api/auth/me", { cookie: session.cookie }), ctx())).status).toBe(401);
      expect((await loginAs(user.username, user.password)).status).toBe(401);
      expect((await remove(user.id)).status).toBe(404);
      const row = await testDb().query("SELECT is_active, deleted_at IS NOT NULL AS deleted FROM users WHERE id = $1", [user.id]);
      expect(row.rows[0]).toEqual({ is_active: false, deleted: true });
      const audit = await testDb().query("SELECT before_data FROM audit_log WHERE action = 'user.delete' AND entity_id = $1", [String(user.id)]);
      expect(audit.rows[0].before_data).toMatchObject({ username: user.username, role: "ATTENTION" });

      // El nombre de usuario queda libre para una persona nueva.
      const reused = await call("userCreate", { method: "POST", body: { username: user.username, displayName: "Nueva", role: "KITCHEN", password: `clave-nueva-${hex()}` } });
      expect(reused.status).toBe(201);
    });

    it("nadie se borra a sí mismo ni borra al último administrador activo", async () => {
      const self = users.ADMIN!;
      const response = await routes.userDelete!(request(`/api/users/${self.id}`, { method: "DELETE", cookie: cookies.ADMIN }), ctx({ id: String(self.id) }));
      expect(response.status).toBe(400);
      const others = await testDb().query<{ id: string }>("UPDATE users SET is_active = false WHERE role = 'ADMIN' AND is_active AND id <> $1 RETURNING id", [self.id]);
      try {
        const formerAdmin = Number(others.rows[0]?.id ?? (await createTestUser("ADMIN", { active: false })).id);
        await expect(deleteUser(self.id, null, { userId: formerAdmin, sessionId: "x" })).rejects.toMatchObject({ message: "Tiene que quedar al menos un administrador activo." });
      } finally {
        await testDb().query("UPDATE users SET is_active = true WHERE id = ANY($1::bigint[])", [others.rows.map((r) => r.id)]);
      }
    });

    it("cambio de contraseña: la vieja deja de servir y se cierran sus sesiones (las propias, menos la actual)", async () => {
      const user = await createTestUser("ATTENTION");
      const session = await loginAs(user.username, user.password);
      const password = `otra-clave-${hex()}`;
      expect((await call("userPassword", { method: "POST", params: { id: String(user.id) }, body: { password } })).status).toBe(200);
      expect((await routes.me!(request("/api/auth/me", { cookie: session.cookie }), ctx())).status).toBe(401);
      expect((await loginAs(user.username, user.password)).status).toBe(401);
      const relogin = await loginAs(user.username, password);
      expect(relogin.status).toBe(200);
      expect(relogin.redirectTo).toBe("/cambiar-clave"); // asignada por el ADMIN → provisoria

      const admin = await createTestUser("ADMIN");
      const current = await loginAs(admin.username, admin.password);
      const otherDevice = await loginAs(admin.username, admin.password);
      const own = await routes.userPassword!(request(`/api/users/${admin.id}/password`, { method: "POST", cookie: current.cookie, body: { password: `mi-clave-${hex()}` } }), ctx({ id: String(admin.id) }));
      expect(own.status).toBe(200);
      const meAfter = await routes.me!(request("/api/auth/me", { cookie: current.cookie }), ctx());
      expect(meAfter.status).toBe(200);
      expect((await meAfter.json()).mustChangePassword).toBe(false); // la propia no es provisoria
      expect((await routes.me!(request("/api/auth/me", { cookie: otherDevice.cookie }), ctx())).status).toBe(401);
      const audit = await testDb().query<{ after_data: unknown }>("SELECT after_data FROM audit_log WHERE action = 'user.password_reset' AND entity_id = $1", [String(user.id)]);
      expect(audit.rows[0]!.after_data).toBeNull();
    });
  });
});
