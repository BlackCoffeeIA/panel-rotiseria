import { randomBytes, randomInt } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPool } from "@/lib/db/pool";
import { getRedis } from "@/lib/redis/client";
import { closeTestDb, createTestUser, INTEGRATION_ENABLED, testDb, uniqueIp } from "./helpers";

const ORIGIN = "http://localhost:3999";
process.env.PANEL_ORIGIN = ORIGIN;

type Route = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
const ctx = (params: Record<string, string> = {}) => ({ params: Promise.resolve(params) });
const key = () => `k-${randomBytes(8).toString("hex")}`;

function request(pathname: string, init: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) {
  const headers = new Headers({ origin: ORIGIN, "x-forwarded-for": uniqueIp(), ...init.headers });
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  return new NextRequest(`${ORIGIN}${pathname}`, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
}

describe.skipIf(!INTEGRATION_ENABLED)("API de chats y WhatsApp (integración)", () => {
  let routes: Record<string, Route>;
  const cookies: Record<string, string> = {};
  let conversationId = 0;
  const phone = `+54911${randomInt(10_000_000, 99_999_999)}`;

  beforeAll(async () => {
    const load = async (p: string, method: string) => (await import(p))[method] as Route;
    routes = {
      login: await load("@/app/api/auth/login/route", "POST"),
      list: await load("@/app/api/conversations/route", "GET"),
      detail: await load("@/app/api/conversations/[id]/route", "GET"),
      link: await load("@/app/api/conversations/[id]/route", "PATCH"),
      send: await load("@/app/api/conversations/[id]/messages/route", "POST"),
      read: await load("@/app/api/conversations/[id]/read/route", "POST"),
      retry: await load("@/app/api/messages/[id]/retry/route", "POST"),
      discard: await load("@/app/api/messages/[id]/discard/route", "POST"),
      status: await load("@/app/api/whatsapp/status/route", "GET"),
      qr: await load("@/app/api/whatsapp/qr/route", "GET"),
      actions: await load("@/app/api/whatsapp/actions/route", "POST"),
      problems: await load("@/app/api/whatsapp/problems/route", "GET"),
    };
    for (const role of ["ADMIN", "ATTENTION", "KITCHEN"] as const) {
      const user = await createTestUser(role);
      const response = await routes.login!(request("/api/auth/login", { method: "POST", body: { username: user.username, password: user.password } }), ctx());
      cookies[role] = (response.headers.get("set-cookie") ?? "").split(";")[0]!;
    }
    const conversation = await testDb().query<{ id: string }>(
      "INSERT INTO conversations (wa_jid, phone_e164, profile_name, unread_count, last_message_at) VALUES ($1, $2, 'Lucía', 2, now()) RETURNING id",
      [`${phone.slice(1)}@s.whatsapp.net`, phone],
    );
    conversationId = Number(conversation.rows[0]!.id);
    await testDb().query("INSERT INTO messages (conversation_id, external_id, direction, body, source) VALUES ($1, $2, 'IN', 'Hola, ¿tienen muzza?', 'CUSTOMER')", [
      conversationId,
      `IN-${key()}`,
    ]);
  });

  afterAll(async () => {
    await closeTestDb();
    await getPool().end();
    getRedis().disconnect();
  });

  const send = (cookie: string, body: unknown, idempotencyKey?: string) =>
    routes.send!(
      request(`/api/conversations/${conversationId}/messages`, { method: "POST", cookie, body, headers: idempotencyKey ? { "idempotency-key": idempotencyKey } : {} }),
      ctx({ id: String(conversationId) }),
    );

  it("KITCHEN no accede a chats ni al estado de WhatsApp", async () => {
    expect((await routes.list!(request("/api/conversations", { cookie: cookies.KITCHEN }), ctx())).status).toBe(403);
    expect((await send(cookies.KITCHEN!, { body: "x" }, key())).status).toBe(403);
    expect((await routes.status!(request("/api/whatsapp/status", { cookie: cookies.KITCHEN }), ctx())).status).toBe(403);
  });

  it("bandeja y detalle con los mensajes", async () => {
    const list = await (await routes.list!(request("/api/conversations", { cookie: cookies.ATTENTION }), ctx())).json();
    expect(list.items.find((c: { id: number }) => c.id === conversationId)).toMatchObject({ profileName: "Lucía", unreadCount: 2 });
    const detail = await (await routes.detail!(request(`/api/conversations/${conversationId}`, { cookie: cookies.ATTENTION }), ctx({ id: String(conversationId) }))).json();
    expect(detail.messages.at(-1)).toMatchObject({ direction: "IN", body: "Hola, ¿tienen muzza?" });
  });

  it("enviar exige Idempotency-Key; crea PENDING + envío en cola + evento; repetir la clave no duplica", async () => {
    expect((await send(cookies.ATTENTION!, { body: "Sí, ¿grande?" })).status).toBe(400);
    const requestKey = key();
    const first = await send(cookies.ATTENTION!, { body: "Sí, ¿grande?" }, requestKey);
    expect(first.status).toBe(201);
    const { messageId } = await first.json();
    const again = await send(cookies.ATTENTION!, { body: "Sí, ¿grande?" }, requestKey);
    expect(again.status).toBe(200);
    expect((await again.json()).messageId).toBe(messageId);

    const rows = await testDb().query("SELECT send_status, source FROM messages WHERE client_request_id = $1", [requestKey]);
    expect(rows.rows).toEqual([{ send_status: "PENDING", source: "PANEL" }]);
    const outbound = await testDb().query("SELECT status, kind, to_jid FROM outbound_messages WHERE message_id = $1", [messageId]);
    expect(outbound.rows).toEqual([{ status: "PENDING", kind: "MANUAL", to_jid: `${phone.slice(1)}@s.whatsapp.net` }]);
    const events = await testDb().query("SELECT event_type FROM outbox_events WHERE aggregate_type = 'message' AND aggregate_id = $1", [messageId]);
    expect(events.rows).toEqual([{ event_type: "message.send_requested" }]);
    // Responder deja la conversación como leída.
    const unread = await testDb().query("SELECT unread_count FROM conversations WHERE id = $1", [conversationId]);
    expect(unread.rows[0]).toEqual({ unread_count: 0 });
  });

  it("valida el mensaje vacío y el Origin", async () => {
    expect((await send(cookies.ATTENTION!, { body: "   " }, key())).status).toBe(422);
    const evil = await routes.send!(
      new NextRequest(`${ORIGIN}/api/conversations/${conversationId}/messages`, {
        method: "POST",
        headers: { origin: "https://evil.example", cookie: cookies.ATTENTION!, "content-type": "application/json", "idempotency-key": key() },
        body: JSON.stringify({ body: "x" }),
      }),
      ctx({ id: String(conversationId) }),
    );
    expect(evil.status).toBe(403);
  });

  it("reintentar: DEAD vuelve a la cola; UNCERTAIN exige confirmación explícita; descartar", async () => {
    const created = await (await send(cookies.ATTENTION!, { body: "Mensaje que falló" }, key())).json();
    const id = created.messageId;
    const setStatus = (status: string) => testDb().query("UPDATE outbound_messages SET status = $2 WHERE message_id = $1", [id, status]);
    const retry = (body: unknown = {}) => routes.retry!(request(`/api/messages/${id}/retry`, { method: "POST", cookie: cookies.ATTENTION, body }), ctx({ id: String(id) }));

    expect((await retry()).status).toBe(422); // todavía PENDING: no hace falta reintento
    await setStatus("DEAD");
    expect((await retry()).status).toBe(200);
    expect((await testDb().query("SELECT status, attempts FROM outbound_messages WHERE message_id = $1", [id])).rows[0]).toEqual({ status: "PENDING", attempts: 0 });

    await setStatus("UNCERTAIN");
    const blocked = await retry();
    expect(blocked.status).toBe(422);
    expect((await blocked.json()).error.code).toBe("CONFIRMATION_REQUIRED");
    expect((await retry({ confirmUncertain: true })).status).toBe(200);

    await setStatus("DEAD");
    const problems = await (await routes.problems!(request("/api/whatsapp/problems", { cookie: cookies.ATTENTION }), ctx())).json();
    expect(problems.items.some((p: { messageId: number }) => p.messageId === id)).toBe(true);
    expect((await routes.discard!(request(`/api/messages/${id}/discard`, { method: "POST", cookie: cookies.ATTENTION }), ctx({ id: String(id) }))).status).toBe(200);
    expect((await testDb().query("SELECT status FROM outbound_messages WHERE message_id = $1", [id])).rows[0]).toEqual({ status: "CANCELLED" });
  });

  it("vincular a un cliente existente; uno inexistente → 422", async () => {
    const customer = await testDb().query<{ id: string }>("INSERT INTO customers (full_name, phone_e164) VALUES ('Lucía Chat', $1) RETURNING id", [`+54911${randomInt(10_000_000, 99_999_999)}`]);
    const link = (customerId: number) =>
      routes.link!(request(`/api/conversations/${conversationId}`, { method: "PATCH", cookie: cookies.ATTENTION, body: { customerId } }), ctx({ id: String(conversationId) }));
    expect((await link(Number(customer.rows[0]!.id))).status).toBe(200);
    expect((await link(999_999_999)).status).toBe(422);
    const detail = await (await routes.detail!(request(`/api/conversations/${conversationId}`, { cookie: cookies.ATTENTION }), ctx({ id: String(conversationId) }))).json();
    expect(detail.customerName).toBe("Lucía Chat");
  });

  it("estado: sin señal de vida del bot se informa desconectado aunque el último estado guardado diga conectado", async () => {
    await testDb().query("UPDATE whatsapp_connection_state SET status = 'CONNECTED', phone_e164 = '+5491100000999', bot_heartbeat_at = now() - interval '5 minutes'");
    let status = await (await routes.status!(request("/api/whatsapp/status", { cookie: cookies.ATTENTION }), ctx())).json();
    expect(status).toMatchObject({ connection: "DISCONNECTED", botAlive: false, phoneE164: null });
    await testDb().query("UPDATE whatsapp_connection_state SET bot_heartbeat_at = now()");
    status = await (await routes.status!(request("/api/whatsapp/status", { cookie: cookies.ATTENTION }), ctx())).json();
    expect(status).toMatchObject({ connection: "CONNECTED", botAlive: true, phoneE164: "+5491100000999" });
    expect(JSON.stringify(status)).not.toContain('"qr"');
  });

  it("QR y acciones de conexión: solo ADMIN", async () => {
    await testDb().query("UPDATE whatsapp_connection_state SET status = 'QR_PENDING', qr = '2@prueba-de-qr', phone_e164 = NULL, bot_heartbeat_at = now()");
    expect((await routes.qr!(request("/api/whatsapp/qr", { cookie: cookies.ATTENTION }), ctx())).status).toBe(403);
    const qr = await routes.qr!(request("/api/whatsapp/qr", { cookie: cookies.ADMIN }), ctx());
    expect(qr.status).toBe(200);
    expect(qr.headers.get("cache-control")).toBe("no-store");
    expect((await qr.json()).dataUrl).toMatch(/^data:image\/png;base64,/);

    const act = (cookie: string, action: string) => routes.actions!(request("/api/whatsapp/actions", { method: "POST", cookie, body: { action } }), ctx());
    expect((await act(cookies.ATTENTION!, "LOGOUT")).status).toBe(403);
    expect((await act(cookies.ADMIN!, "BORRAR_TODO")).status).toBe(422);
    expect((await act(cookies.ADMIN!, "LOGOUT")).status).toBe(202);
    const row = await testDb().query("SELECT requested_action FROM whatsapp_connection_state");
    expect(row.rows[0]).toEqual({ requested_action: "LOGOUT" });
    await testDb().query("UPDATE whatsapp_connection_state SET status = 'DISCONNECTED', qr = NULL, requested_action = NULL");
  });
});
