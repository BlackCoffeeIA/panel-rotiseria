import { randomInt } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { AiAgent, audioForModel, FALLBACK_MESSAGE, finalReminder, greeting, LARGE_ORDER_MESSAGE, MAX_AUDIO_SECONDS, systemPrompt, toChat, whatsappMarkdown } from "../src/ai/agent.js";
import { FakeAiModel } from "../src/ai/fake-model.js";
import { PanelError, type PanelClient, type PanelContext, type PanelOrderInput } from "../src/ai/panel-client.js";
import type { BotConfig } from "../src/config.js";
import { closePool } from "../src/db.js";
import { findAiConversation, recentMessages } from "../src/repositories/ai.js";
import { createCustomer, createOrder, db, INTEGRATION_ENABLED, randomPhone, testConfig, uid } from "./helpers.js";

/** Panel simulado: mismas reglas de precios que el real (precio × cantidad + envío de la zona). */
class FakePanel implements PanelClient {
  openNow = true;
  readonly orders: { conversationId: number; customerName: string | null; order: PanelOrderInput; expectedTotalCents: number }[] = [];
  readonly created: { id: number; number: number }[] = [];
  nextCreateError: PanelError | null = null;
  readonly ctx: PanelContext = {
    now: new Date().toISOString(),
    openNow: true,
    business: { name: "Rotisería Test", address: "Calle 1", minOrderCents: 0, prepTimeMinutes: 25, deliveryTimeMinutes: 40, pickupEnabled: true, deliveryEnabled: true, deliveryZonesEnabled: true },
    hours: ["Lunes: 19:00 a 00:00"],
    zones: [{ id: 7, name: "Centro", feeCents: 150000, estimatedMinutes: 30 }],
    paymentMethods: [{ code: "CASH", name: "Efectivo" }],
    products: [
      { id: 1, category: "Pizzas", name: "Muzzarella", description: "Clásica", type: "SIMPLE", available: true, priceCents: null, variants: [{ id: 11, name: "Grande", priceCents: 1100000, available: true }, { id: 12, name: "Mediana", priceCents: 850000, available: true }], extras: [], comboComponents: null },
      { id: 2, category: "Bebidas", name: "Gaseosa", description: "", type: "SIMPLE", available: true, priceCents: 300000, variants: [], extras: [], comboComponents: null },
    ],
  };

  async context() {
    return { ...this.ctx, openNow: this.openNow };
  }
  private price(item: PanelOrderInput["items"][number]) {
    const product = this.ctx.products.find((p) => p.id === item.productId);
    if (!product) throw new PanelError(422, "VALIDATION_ERROR", "El producto no existe.");
    return product.priceCents ?? product.variants.find((v) => v.id === item.variantId)?.priceCents ?? 0;
  }
  async quote(order: PanelOrderInput) {
    const items = order.items.map((item) => {
      const unit = this.price(item);
      const product = this.ctx.products.find((p) => p.id === item.productId)!;
      return { productName: product.name, variantName: product.variants.find((v) => v.id === item.variantId)?.name ?? null, quantity: item.quantity, unitPriceCents: unit, extrasUnitCents: 0, lineTotalCents: unit * item.quantity, extras: [] };
    });
    const subtotalCents = items.reduce((sum, i) => sum + i.lineTotalCents, 0);
    const deliveryFeeCents = order.deliveryType === "DELIVERY" ? (this.ctx.zones.find((z) => z.id === order.zoneId)?.feeCents ?? 0) : 0;
    return { items, subtotalCents, deliveryFeeCents, totalCents: subtotalCents + deliveryFeeCents };
  }
  async createOrder(input: FakePanel["orders"][number]) {
    if (this.nextCreateError) throw this.nextCreateError;
    this.orders.push(input);
    // Pedido real en la base de test (las cotizaciones lo referencian).
    const customer = await createCustomer(input.customerName ?? "Cliente IA");
    const order = await createOrder(customer, "PICKUP", "NEW");
    this.created.push(order);
    return { id: order.id, number: order.number, totalCents: input.expectedTotalCents, customerId: customer.id };
  }
  addresses: Awaited<ReturnType<PanelClient["customerAddresses"]>> = [];
  async customerAddresses() {
    return this.addresses;
  }
  async customerOrders() {
    return [{ number: 1001, status: "PREPARING", statusLabel: "En preparación", deliveryType: "PICKUP" as const, totalCents: 1100000, createdAt: new Date().toISOString() }];
  }
}

/** El modelo mira el menú y cotiza en la misma respuesta (cotizar_pedido lo exige). */
const quoteSteps = (args: unknown) => [FakeAiModel.tool("ver_menu", {}), FakeAiModel.tool("cotizar_pedido", args)];

const AI_ENV = {
  AI_ENABLED: "true",
  OPENAI_API_KEY: "sk-test",
  OPENAI_MODEL: "modelo-de-prueba",
  AI_PRICE_INPUT_USD_PER_MTOK: "0.25",
  AI_PRICE_OUTPUT_USD_PER_MTOK: "2",
  AI_PRICE_TRANSCRIBE_USD_PER_MIN: "0.003",
  BOT_INTERNAL_TOKEN: "t".repeat(40),
};

describe.skipIf(!INTEGRATION_ENABLED)("IA del bot (integración, modelo y panel simulados)", () => {
  let model: FakeAiModel;
  let panel: FakePanel;
  let wakes = 0;
  let allowlist: string[] = [];

  const config = (extra: Record<string, string> = {}): BotConfig => testConfig({ ...AI_ENV, WHATSAPP_SEND_ALLOWLIST: allowlist.join(","), ...extra });
  const agent = (cfg = config()) => new AiAgent({ config: cfg, model, panel, wake: () => wakes++ });

  /** Conversación en modo IA con un número permitido y un mensaje del cliente. */
  async function chat(options: { mode?: "AI" | "HUMAN"; phone?: string | null; text?: string; allowed?: boolean; customerId?: number } = {}) {
    const phone = options.phone === undefined ? randomPhone() : options.phone;
    if (phone && options.allowed !== false) allowlist.push(phone);
    const jid = phone ? `${phone.slice(1)}@s.whatsapp.net` : `${randomInt(10 ** 11, 10 ** 12)}@lid`;
    const conversation = await db().query<{ id: string }>(
      "INSERT INTO conversations (wa_jid, phone_e164, mode, customer_id) VALUES ($1, $2, $3, $4) RETURNING id",
      [jid, phone, options.mode ?? "AI", options.customerId ?? null],
    );
    const id = Number(conversation.rows[0]!.id);
    if (options.text !== "") await say(id, options.text ?? "Hola, ¿qué pizzas tienen?");
    return { id, phone, jid };
  }

  async function say(conversationId: number, body: string, createdAt = new Date()) {
    const result = await db().query<{ id: string }>(
      "INSERT INTO messages (conversation_id, external_id, direction, body, source, created_at) VALUES ($1, $2, 'IN', $3, 'CUSTOMER', $4) RETURNING id",
      [conversationId, `IN${uid()}${uid()}`, body, createdAt],
    );
    return Number(result.rows[0]!.id);
  }

  const outgoing = async (conversationId: number) =>
    (
      await db().query<{ body: string; source: string; kind: string }>(
        "SELECT m.body, m.source, o.kind FROM messages m JOIN outbound_messages o ON o.message_id = m.id WHERE m.conversation_id = $1 ORDER BY m.id",
        [conversationId],
      )
    ).rows;

  const runs = async (conversationId: number) =>
    (await db().query<{ outcome: string; cost_micros: string; kind: string; detail: string | null }>("SELECT outcome, cost_micros, kind, detail FROM ai_runs WHERE conversation_id = $1 ORDER BY id", [conversationId])).rows;

  beforeEach(async () => {
    model = new FakeAiModel();
    panel = new FakePanel();
    wakes = 0;
    allowlist = [];
    await db().query("UPDATE ai_settings SET enabled = true, daily_budget_micros = 100000000");
  });

  afterAll(async () => {
    await db().query("UPDATE ai_settings SET enabled = false, daily_budget_micros = 1000000");
    await closePool();
  });

  describe("cuándo responde", () => {
    it("modo humano, IA apagada en el panel o configuración incompleta: no llama al modelo", async () => {
      const human = await chat({ mode: "HUMAN" });
      expect(await agent().run(human.id)).toBe("skipped:human_mode");
      const ai = await chat();
      expect(await agent(config({ OPENAI_API_KEY: "" })).run(ai.id)).toBe("skipped:not_ready");
      await db().query("UPDATE ai_settings SET enabled = false");
      expect(await agent().run(ai.id)).toBe("skipped:disabled");
      expect(model.requests).toHaveLength(0);
    });

    it("responde una vez por mensaje: la respuesta va a la cola como IA y queda el costo registrado", async () => {
      const conv = await chat();
      model.steps.push(FakeAiModel.text("¡Hola! Tenemos muzzarella y más. ¿Querés ver el menú?"));
      expect(await agent().run(conv.id)).toBe("replied");
      expect(await outgoing(conv.id)).toEqual([{ body: "¡Hola! Tenemos muzzarella y más. ¿Querés ver el menú?", source: "BOT", kind: "AI" }]);
      expect(wakes).toBe(1);
      // 1000 tokens × 0,25 + 100 tokens × 2 = 450 millonésimas de dólar.
      expect(await runs(conv.id)).toMatchObject([{ outcome: "REPLIED", cost_micros: "450", kind: "REPLY" }]);
      expect(await agent().run(conv.id)).toBe("skipped:no_new_messages");
      expect(model.requests).toHaveLength(1);
    });

    it("dos ejecuciones simultáneas sobre el mismo chat responden una sola vez", async () => {
      const conv = await chat();
      model.steps.push(FakeAiModel.text("Hola"), FakeAiModel.text("Hola otra vez"));
      const results = await Promise.all([agent().run(conv.id), agent().run(conv.id)]);
      expect((await outgoing(conv.id)).length).toBeLessThanOrEqual(1);
      expect(results).toContain("replied");
    });

    it("fuera de la lista de permitidos o con mensajes viejos no gasta en el modelo", async () => {
      const blocked = await chat({ allowed: false });
      expect(await agent().run(blocked.id)).toBe("skipped:not_allowed");
      const old = await chat({ text: "" });
      await say(old.id, "hola de hace una hora", new Date(Date.now() - 60 * 60_000));
      expect(await agent().run(old.id)).toBe("skipped:stale");
      expect(model.requests).toHaveLength(0);
    });

    it("el modelo no recibe números de teléfono", async () => {
      const conv = await chat();
      model.steps.push(FakeAiModel.text("Hola"));
      await agent().run(conv.id);
      const sent = JSON.stringify(model.requests[0]!.messages);
      expect(sent).not.toContain(conv.phone!.slice(1));
      expect(sent).toContain("Rotisería Test");
    });
  });

  describe("precios: nunca inventados", () => {
    it("un precio que sale de ver_menu se acepta", async () => {
      const conv = await chat();
      model.steps.push(FakeAiModel.tool("ver_menu", { busqueda: "muzza" }), FakeAiModel.text("La muzzarella grande sale $ 11.000."));
      expect(await agent().run(conv.id)).toBe("replied");
    });

    it("precio inventado: hasta dos intentos de corrección (el último pide responder sin importes); si insiste, no se envía y pasa a una persona", async () => {
      const fixed = await chat();
      model.steps.push(FakeAiModel.text("La grande sale $ 9.999."), FakeAiModel.tool("ver_menu", {}), FakeAiModel.text("La grande sale $ 11.000."));
      expect(await agent().run(fixed.id)).toBe("replied");

      const conv = await chat();
      model.steps.push(FakeAiModel.text("La grande sale $ 9.999."), FakeAiModel.text("Te dije: $ 9.999."), FakeAiModel.text("Insisto: $ 9.999."));
      expect(await agent().run(conv.id)).toBe("blocked");
      expect(model.requests.at(-1)!.messages.at(-1)!.content).toContain("Último intento: respondé SIN ningún importe");
      expect((await outgoing(conv.id)).map((m) => m.body)).toEqual([FALLBACK_MESSAGE]);
      expect(await findAiConversation(conv.id)).toMatchObject({ mode: "HUMAN", needsHuman: true });
      expect((await runs(conv.id))[0]).toMatchObject({ outcome: "BLOCKED" });
    });
  });

  it("con dirección guardada, las instrucciones dicen preguntar si es esa (sin pedirla de nuevo)", async () => {
    const customer = await createCustomer();
    panel.addresses = [
      { street: "Calle Nueva 55", details: "", deliveryInstructions: "", zoneId: null, zoneName: null, isDefault: false },
      { street: "Av. Rivadavia 1234", details: "Depto 3B", deliveryInstructions: "Timbre roto", zoneId: 7, zoneName: "Centro", isDefault: true },
    ];
    const conv = await chat({ text: "quiero una muzza grande para delivery", customerId: customer.id });
    model.steps.push(FakeAiModel.text("¿Te lo enviamos a *Av. Rivadavia 1234 (Depto 3B)*?"));
    await agent().run(conv.id);
    const prompt = model.requests[0]!.messages[0]!.content ?? "";
    expect(prompt).toContain("principal *Av. Rivadavia 1234 (Depto 3B)*; otras: Calle Nueva 55");
    expect(prompt).toContain('"¿Te lo enviamos a *Av. Rivadavia 1234 (Depto 3B)*?"');
    expect(prompt).toContain('address = {"street":"Av. Rivadavia 1234","details":"Depto 3B","instructions":"Timbre roto"} y zoneId = 7');
    expect(prompt).toContain("queda como su dirección principal");

    panel.addresses = [];
    const other = await chat({ text: "quiero una muzza grande para delivery", customerId: (await createCustomer()).id });
    model.steps.push(FakeAiModel.text("¿A qué dirección?"));
    await agent().run(other.id);
    expect(model.requests.at(-1)!.messages[0]!.content).toContain("el cliente no tiene. Si es delivery, pedile la dirección");
  });

  it("caso real: si el cliente vuelve horas después, recibe de nuevo la bienvenida", async () => {
    const conv = await chat({ text: "" });
    await db().query("INSERT INTO messages (conversation_id, direction, body, send_status, source, created_at) VALUES ($1, 'OUT', 'Gracias por tu pedido', 'SENT', 'BOT', now() - interval '7 hours')", [conv.id]);
    await say(conv.id, "Hola");
    model.steps.push(FakeAiModel.text("¡Hola!"));
    await agent().run(conv.id);
    expect(model.requests.at(-1)!.messages[0]!.content).toContain("Es el primer mensaje del chat");

    await say(conv.id, "Hola de nuevo");
    model.steps.push(FakeAiModel.text("¡Hola!"));
    await agent().run(conv.id);
    expect(model.requests.at(-1)!.messages[0]!.content).toContain("Ya saludaste antes en este chat");
  });

  it("pedido grande (10 pizzas o más) → pasa a una persona sin gastar en el modelo", async () => {
    const conv = await chat({ text: "necesito 30 pizzas para un cumple el sábado" });
    expect(await agent().run(conv.id)).toBe("handoff");
    expect(model.requests).toHaveLength(0);
    expect((await outgoing(conv.id)).map((m) => m.body)).toEqual([LARGE_ORDER_MESSAGE]);
    expect(await findAiConversation(conv.id)).toMatchObject({ mode: "HUMAN", needsHuman: true });
  });

  it("'quiero una pizza' → si insiste en listar sin precios, el sistema agrega los precios del menú", async () => {
    panel.ctx.products.push({ id: 3, category: "Pizzas", name: "Napolitana", description: "", type: "SIMPLE", available: true, priceCents: 1200000, variants: [], extras: [], comboComponents: null });
    const conv = await chat({ text: "quiero una pizza" });
    const list = "Tengo estas opciones:\n• Muzzarella\n• Napolitana\n¿Cuál te gustaría? 🍕";
    model.steps.push(FakeAiModel.text(list), FakeAiModel.text(list), FakeAiModel.text(list));
    expect(await agent().run(conv.id)).toBe("replied");
    expect(String(model.requests[1]!.messages.at(-1)!.content)).toContain("poné el precio de cada uno");
    const [sent] = await outgoing(conv.id);
    expect(sent!.body.startsWith("Tengo estas opciones:")).toBe(true);
    expect(sent!.body).toContain("$ 12.000");
    expect(sent!.body).toContain("$ 11.000");
  });

  it("caso real: cuentas con importes (\"$ 11.000 + $ 500\") se corrigen; si insiste, se envía igual (es leve)", async () => {
    const conv = await chat({ text: "cuánto sale la grande con aceitunas?" });
    model.steps.push(FakeAiModel.tool("ver_menu", {}), FakeAiModel.text("Sale $ 11.000 + $ 3.000."), FakeAiModel.text("La grande sale $ 11.000 y la gaseosa $ 3.000."));
    expect(await agent().run(conv.id)).toBe("replied");
    expect((await outgoing(conv.id)).at(-1)!.body).toBe("La grande sale $ 11.000 y la gaseosa $ 3.000.");

    const stubborn = await chat({ text: "cuánto sale la grande con aceitunas?" });
    model.steps.push(FakeAiModel.tool("ver_menu", {}), FakeAiModel.text("Sale $ 11.000 + $ 3.000."), FakeAiModel.text("Son $ 11.000 + $ 3.000."), FakeAiModel.text("Te repito: $ 11.000 + $ 3.000."));
    expect(await agent().run(stubborn.id)).toBe("replied");
    expect(await findAiConversation(stubborn.id)).toMatchObject({ mode: "AI" });
  });

  describe("pedidos", () => {
    const quoteArgs = { items: [{ productId: 1, variantId: 11, quantity: 1 }, { productId: 2, quantity: 2 }], deliveryType: "PICKUP", paymentMethod: "CASH" };

    it("cotiza con precios del sistema, el cliente ve el resumen y recién al confirmar se registra el pedido", async () => {
      const conv = await chat({ text: "Quiero una muzza grande y dos gaseosas para retirar, pago en efectivo" });
      model.steps.push(...quoteSteps(quoteArgs), FakeAiModel.text("¡Perfecto! Te paso el detalle."));
      expect(await agent().run(conv.id)).toBe("replied");
      const [shown] = await outgoing(conv.id);
      // El modelo no incluyó el total: el sistema agrega el resumen que arma él mismo.
      expect(shown!.body).toContain("*Total: $ 17.000*");
      expect(shown!.body.startsWith("¡Perfecto! Te paso el detalle.")).toBe(true);
      expect(shown!.body).toContain("¿Confirmás el pedido?");
      const quote = await db().query<{ id: string; status: string; total_cents: string }>("SELECT id, status, total_cents FROM ai_quotes WHERE conversation_id = $1", [conv.id]);
      expect(quote.rows[0]).toMatchObject({ status: "OPEN", total_cents: "1700000" });
      expect(panel.orders).toHaveLength(0);

      await say(conv.id, "Sí, confirmo. Soy Ana Gómez");
      const quoteId = Number(quote.rows[0]!.id);
      model.steps.push(FakeAiModel.tool("confirmar_pedido", { customerName: "Ana Gómez" }), FakeAiModel.text("¡Listo Ana! Tu pedido quedó registrado."));
      expect(await agent().run(conv.id)).toBe("replied");
      expect(panel.orders).toEqual([{ conversationId: conv.id, customerName: "Ana Gómez", order: expect.objectContaining({ paymentMethod: "CASH" }), expectedTotalCents: 1700000 }]);
      const after = await db().query<{ status: string; order_id: string }>("SELECT status, order_id FROM ai_quotes WHERE id = $1", [quoteId]);
      const created = panel.created[0]!;
      expect(after.rows[0]).toEqual({ status: "ORDERED", order_id: String(created.id) });
      expect((await runs(conv.id)).at(-1)).toMatchObject({ outcome: "REPLIED", detail: `Pedido #${created.number} registrado.` });
      // El mensaje lo arma el sistema (el modelo había escrito "¡Listo Ana! Tu pedido quedó registrado.").
      const confirmation = (await outgoing(conv.id)).at(-1)!.body;
      expect(confirmation).toContain(`Número de pedido: *${created.number}*`);
      expect(confirmation).toContain("Total a pagar: *$ 17.000*");
      expect(confirmation).not.toContain("lo confirma en breve");
    });

    it("caso real: si el modelo reescribe el resumen, se manda el original armado por el sistema", async () => {
      const conv = await chat({ text: "Una gaseosa para retirar, efectivo" });
      model.steps.push(...quoteSteps({ items: [{ productId: 2, quantity: 1 }], deliveryType: "PICKUP", paymentMethod: "CASH" }), FakeAiModel.text("resumen: 1 gaseosa, total $ 3.000. ¿confirmás?"));
      await agent().run(conv.id);
      const body = (await outgoing(conv.id)).at(-1)!.body;
      expect(body.startsWith("🧾 *Resumen del pedido*")).toBe(true);
      expect(body).not.toContain("resumen: 1 gaseosa");
      // Sin nombre registrado, el sistema lo pide junto con el resumen.
      expect(body.endsWith("¿Confirmás el pedido? 😊\nY decime tu nombre y apellido para registrarlo.")).toBe(true);
    });

    it("caso real: si después del resumen el cliente solo da su nombre, no se registra hasta que diga que sí", async () => {
      const conv = await chat({ text: "Una gaseosa para retirar, efectivo" });
      model.steps.push(...quoteSteps({ items: [{ productId: 2, quantity: 1 }], deliveryType: "PICKUP", paymentMethod: "CASH" }), FakeAiModel.text("Te paso el detalle."));
      await agent().run(conv.id);

      await say(conv.id, "a nombre de Ana Gomez");
      model.steps.push(FakeAiModel.tool("confirmar_pedido", { customerName: "Ana Gomez" }), FakeAiModel.text("Gracias Ana. ¿Confirmás el pedido?"));
      await agent().run(conv.id);
      expect(panel.orders).toHaveLength(0);
      expect(model.requests.at(-1)!.messages.at(-1)).toMatchObject({ role: "tool", content: expect.stringContaining("todavía no dijo que sí") });
      expect((await outgoing(conv.id)).at(-1)!.body).toBe("Gracias Ana. ¿Confirmás el pedido?");

      await say(conv.id, "sí");
      model.steps.push(FakeAiModel.tool("confirmar_pedido", { customerName: "Ana Gomez" }), FakeAiModel.text("¡Listo!"));
      await agent().run(conv.id);
      expect(panel.orders).toHaveLength(1);
    });

    it("caso real: al 'sí' confirma la cotización mostrada (Grande), sin adivinar ids ni usar la de un pedido viejo", async () => {
      const conv = await chat({ text: "Una gaseosa para retirar, efectivo" });
      // Pedido anterior en la misma conversación (su cotización queda ORDERED).
      model.steps.push(...quoteSteps({ items: [{ productId: 2, quantity: 1 }], deliveryType: "PICKUP", paymentMethod: "CASH" }), FakeAiModel.text("Te paso el detalle."));
      await agent().run(conv.id);
      await say(conv.id, "Sí");
      model.steps.push(FakeAiModel.tool("confirmar_pedido", { customerName: "Test" }), FakeAiModel.text("¡Listo!"));
      await agent().run(conv.id);
      expect(panel.orders).toHaveLength(1);

      await say(conv.id, "Ahora quiero una muzza grande para retirar, efectivo");
      model.steps.push(...quoteSteps({ items: [{ productId: 1, variantId: 11, quantity: 1 }], deliveryType: "PICKUP", paymentMethod: "CASH" }), FakeAiModel.text("Te paso el detalle."));
      await agent().run(conv.id);
      expect((await outgoing(conv.id)).at(-1)!.body).toContain("Grande");

      await say(conv.id, "Si");
      model.requests.length = 0;
      model.steps.push(FakeAiModel.tool("confirmar_pedido", {}), FakeAiModel.text("¡Listo! Ya lo registramos."));
      expect(await agent().run(conv.id)).toBe("replied");
      // Al modelo le llega al final el resumen pendiente y la indicación de confirmarlo (no volver a cotizar).
      const reminder = model.requests[0]!.messages.at(-1)!.content ?? "";
      expect(reminder).toContain("Muzzarella (Grande)");
      expect(reminder).toContain("usá confirmar_pedido sin volver a cotizar");
      expect(panel.orders).toHaveLength(2);
      expect(panel.orders[1]!.order.items).toEqual([{ productId: 1, variantId: 11, quantity: 1 }]);
      expect(panel.orders[1]!.expectedTotalCents).toBe(1100000);
    });

    it("caso real: cotizar sin mirar el menú no cotiza, pero le da los ids reales y aclara que no es falta de stock", async () => {
      const conv = await chat({ text: "Una muzza grande para retirar, efectivo" });
      const args = { items: [{ productId: 1, variantId: 11, quantity: 1 }], deliveryType: "PICKUP", paymentMethod: "CASH" };
      let toolResult = "";
      model.steps.push(FakeAiModel.tool("cotizar_pedido", { ...args, items: [{ productId: 1, variantId: 12, quantity: 1 }] }), (messages) => {
        toolResult = (messages.at(-1) as { content: string }).content;
        return FakeAiModel.tool("cotizar_pedido", args);
      }, FakeAiModel.text("Te paso el detalle."));
      expect(await agent().run(conv.id)).toBe("replied");
      expect(toolResult).toContain("NO es falta de stock");
      expect(toolResult).toContain('"variantId":11');
      // Solo quedó la cotización con los ids verificados (la Grande).
      const quotes = await db().query<{ status: string; total_cents: string }>("SELECT status, total_cents FROM ai_quotes WHERE conversation_id = $1", [conv.id]);
      expect(quotes.rows).toEqual([{ status: "OPEN", total_cents: "1100000" }]);
    });

    it("caso real: el modelo escribe su propio resumen y pide confirmar sin cotizar → se corrige y se cotiza de verdad", async () => {
      const conv = await chat({ text: "Hola, quiero una muzza grande para retirar, pago efectivo" });
      model.steps.push(
        FakeAiModel.text("Perfecto, un resumen de tu pedido:\n- 1 Pizza Muzzarella Grande\n- Pago: Efectivo\n¿Confirmás el pedido?"),
        ...quoteSteps({ items: [{ productId: 1, variantId: 11, quantity: 1 }], deliveryType: "PICKUP", paymentMethod: "CASH" }),
        FakeAiModel.text("Te paso el detalle."),
      );
      expect(await agent().run(conv.id)).toBe("replied");
      const shown = (await outgoing(conv.id)).at(-1)!.body;
      expect(shown).toContain("Total: $ 11.000");
      expect(shown).not.toContain("Perfecto, un resumen");
    });

    it("confirmar sin un resumen pendiente no registra nada", async () => {
      const conv = await chat({ text: "Sí, confirmo" });
      let toolResult = "";
      model.steps.push(FakeAiModel.tool("confirmar_pedido", { customerName: "Nadie" }), (messages) => {
        toolResult = (messages.at(-1) as { content: string }).content;
        return FakeAiModel.text("¿Qué te gustaría pedir?");
      });
      await agent().run(conv.id);
      expect(toolResult).toContain("No hay un resumen pendiente");
      expect(panel.orders).toHaveLength(0);
    });

    it("no confirma una cotización que el cliente no vio ni respondió", async () => {
      const conv = await chat({ text: "Una gaseosa" });
      let rejection = "";
      model.steps.push(
        ...quoteSteps({ items: [{ productId: 2, quantity: 1 }], deliveryType: "PICKUP", paymentMethod: "CASH" }),
        FakeAiModel.tool("confirmar_pedido", { customerName: "Apurado" }),
        (messages) => {
          rejection = (messages.at(-1) as { content: string }).content;
          return FakeAiModel.text("Te paso el resumen para que lo confirmes.");
        },
      );
      expect(await agent().run(conv.id)).toBe("replied");
      expect(rejection).toContain("todavía no vio");
      expect(panel.orders).toHaveLength(0);
    });

    it("con el local cerrado no cotiza ni toma pedidos", async () => {
      panel.openNow = false;
      const conv = await chat({ text: "Quiero una gaseosa" });
      let toolResult = "";
      model.steps.push(...quoteSteps(quoteArgs), (messages) => {
        toolResult = (messages.at(-1) as { content: string }).content;
        return FakeAiModel.text("Ahora estamos cerrados. Abrimos el lunes a las 19.");
      });
      expect(await agent().run(conv.id)).toBe("replied");
      expect(toolResult).toContain("cerrado");
      expect((await db().query("SELECT 1 FROM ai_quotes WHERE conversation_id = $1", [conv.id])).rowCount).toBe(0);
    });

    it("contacto con número oculto y sin cliente: al confirmar pasa a una persona", async () => {
      // Sin lista de permitidos (como en producción) para aislar la regla del número oculto.
      const production = new AiAgent({ config: testConfig({ ...AI_ENV, APP_ENV: "production" }), model, panel, wake: () => wakes++ });
      const conv = await chat({ phone: null, text: "Una gaseosa para retirar en efectivo" });
      model.steps.push(...quoteSteps({ items: [{ productId: 2, quantity: 1 }], deliveryType: "PICKUP", paymentMethod: "CASH" }), FakeAiModel.text("Te paso el resumen"));
      expect(await production.run(conv.id)).toBe("replied");
      await say(conv.id, "Sí, confirmo");
      model.steps.push(FakeAiModel.tool("confirmar_pedido", { customerName: "Oculto" }), FakeAiModel.text("En breve te atiende una persona."));
      expect(await production.run(conv.id)).toBe("handoff");
      expect(panel.orders).toHaveLength(0);
      expect(await findAiConversation(conv.id)).toMatchObject({ mode: "HUMAN", needsHuman: true });
    });

    it("caso real: resumen escrito de memoria con importes de un pedido viejo → se corrige y se cotiza de verdad", async () => {
      const conv = await chat({ text: "" });
      // Un pedido anterior dejó estos importes en el chat.
      await db().query("INSERT INTO messages (conversation_id, direction, body, send_status, source) VALUES ($1, 'OUT', 'Total: $ 17.000', 'SENT', 'BOT')", [conv.id]);
      await say(conv.id, "Quiero lo mismo que la otra vez");
      model.steps.push(
        FakeAiModel.text("Resumen:\n• Total: $ 17.000\n¿Lo confirmás?"),
        ...quoteSteps(quoteArgs),
        FakeAiModel.text("Te paso el detalle."),
      );
      expect(await agent().run(conv.id)).toBe("replied");
      expect((await db().query("SELECT 1 FROM ai_quotes WHERE conversation_id = $1", [conv.id])).rowCount).toBe(1);
    });

    it("caso real: afirmar 'pedido registrado con el número 1002' sin confirmar_pedido → no se envía y pasa a una persona", async () => {
      const conv = await chat({ text: "Efectivo" });
      model.steps.push(
        FakeAiModel.text("Tu pedido ha sido registrado con el número 1002. ¡Gracias!"),
        FakeAiModel.text("Listo, tu pedido quedó registrado."),
        FakeAiModel.text("Ya quedó registrado tu pedido."),
      );
      expect(await agent().run(conv.id)).toBe("blocked");
      expect(panel.orders).toHaveLength(0);
      expect((await outgoing(conv.id)).map((m) => m.body)).toEqual([FALLBACK_MESSAGE]);
      expect(await findAiConversation(conv.id)).toMatchObject({ mode: "HUMAN", needsHuman: true });
    });

    it("caso real: el medio de pago por nombre ('efectivo') se traduce al código habilitado", async () => {
      const conv = await chat({ text: "Una gaseosa para retirar, pago en efectivo" });
      model.steps.push(...quoteSteps({ items: [{ productId: 2, quantity: 1 }], deliveryType: "PICKUP", paymentMethod: "efectivo" }), FakeAiModel.text("Te paso el detalle."));
      expect(await agent().run(conv.id)).toBe("replied");
      const quote = await db().query<{ pago: string }>("SELECT order_input->>'paymentMethod' AS pago FROM ai_quotes WHERE conversation_id = $1", [conv.id]);
      expect(quote.rows[0]!.pago).toBe("CASH");
    });

    it("con efectivo y transferencia no cotiza hasta que el cliente elige; al confirmar con transferencia van el alias y el CBU", async () => {
      panel.ctx.paymentMethods = [{ code: "CASH", name: "Efectivo" }, { code: "TRANSFER", name: "Transferencia" }];
      panel.ctx.transfer = { alias: "rotiseria.demo", cbu: "0000003100012345678901", holder: "Juan Pérez", bank: "Mercado Pago", note: "Mandanos el comprobante por acá 🙏" };
      const gaseosa = { items: [{ productId: 2, quantity: 1 }], deliveryType: "PICKUP" };
      const conv = await chat({ text: "Una gaseosa para retirar" });
      // El modelo asume efectivo sin preguntar: no se cotiza y se le pide que pregunte.
      model.steps.push(...quoteSteps({ ...gaseosa, paymentMethod: "CASH" }), FakeAiModel.text("¿Pagás con efectivo o transferencia?"));
      expect(await agent().run(conv.id)).toBe("replied");
      expect(String(model.requests.at(-1)!.messages.at(-1)!.content)).toContain("falta que el cliente elija cómo paga");
      expect((await db().query("SELECT 1 FROM ai_quotes WHERE conversation_id = $1", [conv.id])).rowCount).toBe(0);

      await say(conv.id, "con transferencia");
      // Vuelve a asumir efectivo: se le dice lo que eligió el cliente.
      model.steps.push(
        ...quoteSteps({ ...gaseosa, paymentMethod: "CASH" }),
        FakeAiModel.tool("cotizar_pedido", { ...gaseosa, paymentMethod: "TRANSFER" }),
        FakeAiModel.text("¡Perfecto! Te paso el resumen 👇"),
      );
      expect(await agent().run(conv.id)).toBe("replied");
      expect((await outgoing(conv.id)).at(-1)!.body).toContain("Pago: Transferencia");

      await say(conv.id, "si, soy Ana Gomez");
      model.steps.push(FakeAiModel.tool("confirmar_pedido", { customerName: "Ana Gomez" }), FakeAiModel.text("Listo."));
      expect(await agent().run(conv.id)).toBe("replied");
      const confirmation = (await outgoing(conv.id)).at(-1)!.body;
      expect(confirmation).toContain("Total a pagar: *$ 3.000*");
      expect(confirmation).toContain("Alias: *rotiseria.demo*");
      expect(confirmation).toContain("CBU / CVU: *0000003100012345678901*");
      expect(confirmation).toContain("Titular: Juan Pérez");
      expect(confirmation).toContain("Mandanos el comprobante por acá 🙏");
    });

    it("pago en efectivo: la confirmación no lleva datos de transferencia", async () => {
      panel.ctx.paymentMethods = [{ code: "CASH", name: "Efectivo" }, { code: "TRANSFER", name: "Transferencia" }];
      panel.ctx.transfer = { alias: "rotiseria.demo", cbu: "", holder: "Juan Pérez", bank: "", note: "" };
      const conv = await chat({ text: "Una gaseosa para retirar, pago en efectivo" });
      model.steps.push(...quoteSteps({ items: [{ productId: 2, quantity: 1 }], deliveryType: "PICKUP", paymentMethod: "CASH" }), FakeAiModel.text("Te paso el detalle."));
      expect(await agent().run(conv.id)).toBe("replied");
      await say(conv.id, "dale, Ana Gomez");
      model.steps.push(FakeAiModel.tool("confirmar_pedido", { customerName: "Ana Gomez" }), FakeAiModel.text("Listo."));
      expect(await agent().run(conv.id)).toBe("replied");
      expect((await outgoing(conv.id)).at(-1)!.body).not.toContain("rotiseria.demo");
    });

    it("si los precios cambiaron, pide volver a cotizar", async () => {
      const conv = await chat({ text: "Una gaseosa" });
      model.steps.push(...quoteSteps({ items: [{ productId: 2, quantity: 1 }], deliveryType: "PICKUP", paymentMethod: "CASH" }), FakeAiModel.text("Resumen"));
      await agent().run(conv.id);
      const quote = await db().query<{ id: string }>("SELECT id FROM ai_quotes WHERE conversation_id = $1", [conv.id]);
      await say(conv.id, "Sí");
      panel.nextCreateError = new PanelError(409, "PRICE_CHANGED", "cambió");
      let toolResult = "";
      model.steps.push(FakeAiModel.tool("confirmar_pedido", { customerName: "Luis" }), (messages) => {
        toolResult = (messages.at(-1) as { content: string }).content;
        return FakeAiModel.text("Cambió un precio, te paso el nuevo detalle.");
      });
      expect(await agent().run(conv.id)).toBe("replied");
      expect(toolResult).toContain("volvé a cotizar");
      const after = await db().query<{ status: string }>("SELECT status FROM ai_quotes WHERE id = $1", [quote.rows[0]!.id]);
      expect(after.rows[0]!.status).toBe("SUPERSEDED");
    });
  });

  describe("derivación, límites y fallas", () => {
    it("caso real: '¿te acordás mi dirección?' → consulta las direcciones guardadas del cliente y la ofrece", async () => {
      const customer = await createCustomer("Cliente Con Dirección");
      const conv = await chat({ text: "Te acordás mi dirección?", customerId: customer.id });
      panel.addresses = [{ street: "Av. Rivadavia 2122", details: "Depto 3", deliveryInstructions: "", zoneId: 7, zoneName: "Centro", isDefault: true }];
      model.steps.push(FakeAiModel.tool("direcciones_guardadas", {}), FakeAiModel.text("Sí, tengo Av. Rivadavia 2122 (Depto 3). ¿Te lo mandamos ahí?"));
      expect(await agent().run(conv.id)).toBe("replied");
      const toolResult = model.requests.at(-1)!.messages.findLast((m) => m.role === "tool");
      expect(JSON.parse(String(toolResult!.content))).toMatchObject({ direcciones: [{ street: "Av. Rivadavia 2122", details: "Depto 3", zoneId: 7, principal: true }] });
      expect(systemPrompt(await findAiConversation(conv.id).then((c) => c!), await panel.context(), new Date())).toContain("direcciones_guardadas");
    });

    it("sin cliente registrado, direcciones_guardadas pide la dirección (no inventa)", async () => {
      const conv = await chat({ text: "Tienen mi dirección?" });
      model.steps.push(FakeAiModel.tool("direcciones_guardadas", {}), FakeAiModel.text("No la tengo guardada, ¿me la pasás?"));
      expect(await agent().run(conv.id)).toBe("replied");
      const toolResult = model.requests.at(-1)!.messages.findLast((m) => m.role === "tool");
      expect(JSON.parse(String(toolResult!.content))).toMatchObject({ direcciones: [], aviso: expect.stringContaining("pedile la dirección") });
    });

    it("derivar_a_humano: se despide, pasa a modo humano y queda marcada", async () => {
      const conv = await chat({ text: "Quiero hablar con alguien, tengo un reclamo" });
      model.steps.push(FakeAiModel.tool("derivar_a_humano", { motivo: "Reclamo del cliente" }), FakeAiModel.text("Claro, ya te atiende una persona."));
      expect(await agent().run(conv.id)).toBe("handoff");
      expect((await outgoing(conv.id)).map((m) => m.body)).toEqual(["Claro, ya te atiende una persona."]);
      const row = await db().query<{ mode: string; needs_human: boolean; needs_human_reason: string }>("SELECT mode, needs_human, needs_human_reason FROM conversations WHERE id = $1", [conv.id]);
      expect(row.rows[0]).toEqual({ mode: "HUMAN", needs_human: true, needs_human_reason: "Reclamo del cliente" });
    });

    it("límite diario de gasto alcanzado: no llama al modelo y marca el chat para una persona", async () => {
      await db().query("UPDATE ai_settings SET daily_budget_micros = 0");
      const conv = await chat();
      expect(await agent().run(conv.id)).toBe("skipped:budget");
      expect(model.requests).toHaveLength(0);
      expect(await findAiConversation(conv.id)).toMatchObject({ mode: "HUMAN", needsHuman: true });
    });

    it("máximo de respuestas por chat por día", async () => {
      const conv = await chat();
      model.steps.push(FakeAiModel.text("Hola"));
      expect(await agent(config({ AI_MAX_REPLIES_PER_CONVERSATION_PER_DAY: "1" })).run(conv.id)).toBe("replied");
      await say(conv.id, "¿y empanadas?");
      expect(await agent(config({ AI_MAX_REPLIES_PER_CONVERSATION_PER_DAY: "1" })).run(conv.id)).toBe("skipped:cap");
    });

    it("error o demora del modelo: avisa al cliente y pasa a una persona", async () => {
      const failing = await chat();
      model.steps.push(new Error("503 Service Unavailable"));
      expect(await agent().run(failing.id)).toBe("error");
      expect((await outgoing(failing.id)).map((m) => m.body)).toEqual([FALLBACK_MESSAGE]);

      const slow = await chat();
      model.delayMs = 500;
      const cfg = config();
      cfg.ai.timeoutMs = 50;
      expect(await agent(cfg).run(slow.id)).toBe("error");
      expect((await runs(slow.id))[0]!.detail).toContain("Sin respuesta");
      expect(await findAiConversation(slow.id)).toMatchObject({ mode: "HUMAN", needsHuman: true });
    });
  });

  describe("audios", () => {
    async function audioMessage(conversationId: number) {
      const result = await db().query<{ id: string }>(
        "INSERT INTO messages (conversation_id, external_id, direction, type, body, source) VALUES ($1, $2, 'IN', 'AUDIO', '[Audio]', 'CUSTOMER') RETURNING id",
        [conversationId, `AUD${uid()}${uid()}`],
      );
      return Number(result.rows[0]!.id);
    }
    const body = async (id: number) => (await db().query<{ body: string }>("SELECT body FROM messages WHERE id = $1", [id])).rows[0]!.body;

    it("audio corto: se transcribe, queda el texto en el chat y la IA responde a ese texto", async () => {
      const conv = await chat({ text: "" });
      const messageId = await audioMessage(conv.id);
      await agent().handleAudio({ conversationId: conv.id, messageId, seconds: 30, mimetype: "audio/ogg", download: async () => Buffer.from("ogg") });
      expect(await body(messageId)).toBe("🎤 Audio (0:30): quiero una muzza grande");
      expect((await runs(conv.id))[0]).toMatchObject({ kind: "TRANSCRIPTION", outcome: "TRANSCRIBED", cost_micros: "1500" });
      model.steps.push(FakeAiModel.text("¡Dale! ¿Para retirar o delivery?"));
      expect(await agent().run(conv.id)).toBe("replied");
      // Caso real: al modelo le llega como texto del cliente, sin el "🎤 Audio" que lo confundía.
      expect(model.requests[0]!.messages).toContainEqual({ role: "user", content: "[Audio del cliente, transcripción]: quiero una muzza grande" });
      expect(audioForModel("🎤 Audio (no se pudo transcribir)")).toBe("[Audio que no se pudo transcribir]");
      expect(audioForModel("🎤 Audio de 2:35 (no se transcribe: 2 minutos o más)")).toBe("[Audio que no se pudo transcribir]");
    });

    it("audio de 2 minutos o más: no se transcribe ni se responde y pasa a una persona", async () => {
      const conv = await chat({ text: "" });
      const messageId = await audioMessage(conv.id);
      await agent().handleAudio({ conversationId: conv.id, messageId, seconds: MAX_AUDIO_SECONDS, mimetype: "audio/ogg", download: async () => Buffer.from("ogg") });
      expect(model.transcriptions).toBe(0);
      expect(await body(messageId)).toContain("2:00");
      const row = await db().query<{ mode: string; needs_human: boolean; needs_human_reason: string }>("SELECT mode, needs_human, needs_human_reason FROM conversations WHERE id = $1", [conv.id]);
      expect(row.rows[0]).toMatchObject({ mode: "HUMAN", needs_human: true });
      expect(row.rows[0]!.needs_human_reason).toContain("2 minutos");
      expect(await agent().run(conv.id)).toBe("skipped:human_mode");
    });

    it("en modo humano el audio corto también se transcribe (para leerlo en el panel)", async () => {
      const conv = await chat({ mode: "HUMAN", text: "" });
      const messageId = await audioMessage(conv.id);
      await agent().handleAudio({ conversationId: conv.id, messageId, seconds: 12, mimetype: "audio/ogg", download: async () => Buffer.from("ogg") });
      expect(await body(messageId)).toContain("quiero una muzza grande");
    });

    it("si no se puede transcribir en modo IA, pasa a una persona", async () => {
      const conv = await chat({ text: "" });
      const messageId = await audioMessage(conv.id);
      model.transcription = new Error("falló");
      await agent().handleAudio({ conversationId: conv.id, messageId, seconds: 10, mimetype: "audio/ogg", download: async () => Buffer.from("ogg") });
      expect(await body(messageId)).toBe("🎤 Audio (no se pudo transcribir)");
      expect(await findAiConversation(conv.id)).toMatchObject({ mode: "HUMAN", needsHuman: true });
    });
  });

  it("prompt e historial: el local habla como assistant y se marcan las respuestas de personas", async () => {
    const conv = await chat({ text: "hola" });
    await db().query("INSERT INTO messages (conversation_id, direction, body, send_status, source) VALUES ($1, 'OUT', 'Te atiendo yo', 'SENT', 'PANEL')", [conv.id]);
    const chatMessages = toChat(await recentMessages(conv.id, 20));
    expect(chatMessages).toEqual([
      { role: "user", content: "hola" },
      { role: "assistant", content: "(Respondió una persona del local) Te atiendo yo" },
    ]);
    await db().query("INSERT INTO messages (conversation_id, direction, body, send_status, source) VALUES ($1, 'OUT', 'Por favor, ¿podrías escribirlo? No puedo transcribir audios.', 'SENT', 'BOT')", [conv.id]);
    expect(toChat(await recentMessages(conv.id, 20))).toHaveLength(2); // la respuesta equivocada no llega al modelo
    const prompt = systemPrompt((await findAiConversation(conv.id))!, await panel.context(), new Date());
    expect(prompt).toContain("está abierto en este momento");
    expect(prompt).toContain("Martes a domingo: cerrado");
    // El menú de hoy va en las instrucciones (prueba real: inventó categorías sin consultarlo).
    expect(prompt).toContain("• Muzzarella: Grande $ 11.000 / Mediana $ 8.500");
    expect(prompt).toContain("Lunes: 19:00 a 00:00");
    expect(prompt).toContain("Nunca inventes ni calcules precios");
    expect(prompt).toContain("No prometas acciones futuras");
    expect(prompt).toContain("nunca todo en un solo párrafo");
  });

  it("el saludo va en renglones, con el rubro debajo del nombre y emojis", () => {
    expect(greeting("Don Pepe Pizzería x Rotisería")).toBe("¡Hola! 👋 Bienvenido a *Don Pepe*\n🍕 Pizzería y Rotisería\n\n¿En qué te puedo ayudar? 😊");
    expect(greeting("El Buen Pollo Rotisería")).toBe("¡Hola! 👋 Bienvenido a *El Buen Pollo*\n🍗 Rotisería\n\n¿En qué te puedo ayudar? 😊");
    expect(greeting("Lo de Juan")).toBe("¡Hola! 👋 Bienvenido a *Lo de Juan* 🍗\n\n¿En qué te puedo ayudar? 😊");
    expect(greeting("")).toContain("Bienvenido a *el local*");
  });

  it("caso real: el markdown común (**negrita**) se pasa al formato de WhatsApp", () => {
    expect(whatsappMarkdown("- **Número de pedido:** 1002\n## Total\n*ya está*")).toBe("- *Número de pedido:* 1002\nTotal\n*ya está*");
  });

  it("el estado actual del local va al final y manda sobre lo que se dijo antes en el chat", async () => {
    const conv = await chat({ text: "te puedo pedir?" });
    await db().query("INSERT INTO messages (conversation_id, direction, body, send_status, source) VALUES ($1, 'OUT', 'El local está cerrado. Abrimos a las 18:00.', 'SENT', 'BOT')", [conv.id]);
    await db().query("INSERT INTO messages (conversation_id, external_id, direction, body, source) VALUES ($1, $2, 'IN', 'y ahora?', 'CUSTOMER')", [conv.id, `N${uid()}${uid()}`]);
    model.steps.push(FakeAiModel.text("¡Sí! ¿Qué te preparamos?"));
    expect(await agent().run(conv.id)).toBe("replied");
    const last = model.requests[0]!.messages.at(-1)!;
    expect(last.role).toBe("system");
    expect(last.content).toContain("abierto ahora");
    const text = { direction: "IN", type: "TEXT", body: "hola", source: "CUSTOMER" } as Parameters<typeof finalReminder>[0];
    const closed = { ...(await panel.context()), openNow: false };
    expect(finalReminder(text, closed)).toContain("cerrado ahora");
    expect(finalReminder(text, closed)).not.toContain("audio");
    expect(finalReminder({ ...text, type: "AUDIO", body: "🎤 Audio (0:05): una muzza" }, closed)).toContain("ya transcribió");
  });
});
