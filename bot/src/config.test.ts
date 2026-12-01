import { describe, expect, it } from "vitest";
import { aiIssue, loadConfig, transcriptionIssue } from "./config.js";

describe("configuración del bot", () => {
  it("valores seguros por defecto: avisos apagados y espera 2–4 s", () => {
    const config = loadConfig({ APP_ENV: "development" });
    expect(config.notificationsEnabled).toBe(false);
    expect(config.notifyMaxAgeMinutes).toBe(30);
    expect([config.sendDelayMinMs, config.sendDelayMaxMs]).toEqual([2000, 4000]);
  });

  it("fuera de producción siempre hay lista de permitidos (vacía = no se envía nada)", () => {
    expect(loadConfig({ APP_ENV: "development" }).sendAllowlist?.size).toBe(0);
    expect([...loadConfig({ APP_ENV: "development", WHATSAPP_SEND_ALLOWLIST: "+5491122334455, 11 2233, x" }).sendAllowlist!]).toEqual(["+5491122334455"]);
  });

  it("en producción sin lista no hay restricción", () => {
    expect(loadConfig({ APP_ENV: "production" }).sendAllowlist).toBeNull();
    expect(loadConfig({ APP_ENV: "production", WHATSAPP_SEND_ALLOWLIST: "+5491122334455" }).sendAllowlist?.size).toBe(1);
  });

  it("valores inválidos vuelven al valor por defecto; máximo nunca menor que mínimo", () => {
    const config = loadConfig({ WHATSAPP_SEND_DELAY_MIN_MS: "5000", WHATSAPP_SEND_DELAY_MAX_MS: "100" });
    expect(config.sendDelayMaxMs).toBe(5000);
  });

  it("IA apagada por defecto; solo queda lista con clave, modelo, precios y token interno", () => {
    expect(aiIssue(loadConfig({}).ai)).toMatch(/AI_ENABLED/);
    const base = { AI_ENABLED: "true", OPENAI_API_KEY: "sk-test", OPENAI_MODEL: "gpt-test", BOT_INTERNAL_TOKEN: "t".repeat(32) };
    expect(aiIssue(loadConfig(base).ai)).toMatch(/precios/);
    const priced = { ...base, AI_PRICE_INPUT_USD_PER_MTOK: "0.25", AI_PRICE_OUTPUT_USD_PER_MTOK: "2" };
    expect(aiIssue(loadConfig(priced).ai)).toBeNull();
    expect(aiIssue(loadConfig({ ...priced, BOT_INTERNAL_TOKEN: "corto" }).ai)).toMatch(/BOT_INTERNAL_TOKEN/);
    expect(aiIssue(loadConfig({ ...priced, OPENAI_API_KEY: "" }).ai)).toMatch(/OPENAI_API_KEY/);
    expect(transcriptionIssue(loadConfig(priced).ai)).toMatch(/TRANSCRIBE/);
    expect(transcriptionIssue(loadConfig({ ...priced, AI_PRICE_TRANSCRIBE_USD_PER_MIN: "0.003" }).ai)).toBeNull();
    expect(loadConfig(priced).ai).toMatchObject({ baseUrl: "", transcribeModel: "gpt-4o-mini-transcribe", debounceMs: 4000, panelUrl: "http://panel:3000" });
  });

  it("otro proveedor compatible: https o red interna; sin modelo de transcripción no se transcriben audios", () => {
    const priced = { AI_ENABLED: "true", OPENAI_API_KEY: "k", OPENAI_MODEL: "m", BOT_INTERNAL_TOKEN: "t".repeat(32), AI_PRICE_INPUT_USD_PER_MTOK: "0.1", AI_PRICE_OUTPUT_USD_PER_MTOK: "0.4", AI_PRICE_TRANSCRIBE_USD_PER_MIN: "0.003" };
    const gemini = loadConfig({ ...priced, OPENAI_BASE_URL: "https://generativelanguage.googleapis.com/v1beta/openai/" }).ai;
    expect(gemini.baseUrl).toBe("https://generativelanguage.googleapis.com/v1beta/openai");
    expect(aiIssue(gemini)).toBeNull();
    expect(gemini.transcribeModel).toBe("");
    expect(transcriptionIssue(gemini)).toMatch(/OPENAI_TRANSCRIBE_MODEL/);
    expect(transcriptionIssue(loadConfig({ ...priced, OPENAI_BASE_URL: "https://api.groq.com/openai/v1", OPENAI_TRANSCRIBE_MODEL: "whisper-large-v3" }).ai)).toBeNull();
    for (const ok of ["http://ollama:11434/v1", "http://host.docker.internal:11434/v1", "http://localhost:11434/v1", "http://192.168.1.20:11434/v1"]) {
      expect(aiIssue(loadConfig({ ...priced, OPENAI_BASE_URL: ok }).ai)).toBeNull();
    }
    for (const bad of ["http://api.ejemplo.com/v1", "ftp://x/v1", "no-es-url", "https://usuario:clave@api.ejemplo.com/v1", "http://[2001:db8::1]/v1"]) {
      expect(aiIssue(loadConfig({ ...priced, OPENAI_BASE_URL: bad }).ai)).toMatch(/OPENAI_BASE_URL/);
    }
  });
});
