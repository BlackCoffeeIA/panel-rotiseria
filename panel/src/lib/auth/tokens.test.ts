import { describe, expect, it } from "vitest";
import { generateSessionToken, isWellFormedToken, sessionIdFromToken } from "@/lib/auth/tokens";

describe("tokens de sesión", () => {
  it("genera tokens de 256 bits únicos y bien formados", () => {
    const tokens = new Set(Array.from({ length: 200 }, generateSessionToken));
    expect(tokens.size).toBe(200);
    for (const token of tokens) {
      expect(isWellFormedToken(token)).toBe(true);
      expect(Buffer.from(token, "base64url")).toHaveLength(32);
    }
  });

  it("el id guardado es el SHA-256 del token, nunca el token", () => {
    const token = generateSessionToken();
    const id = sessionIdFromToken(token);
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(id).not.toContain(token);
    expect(sessionIdFromToken(token)).toBe(id);
  });

  it("descarta cookies malformadas", () => {
    expect(isWellFormedToken("")).toBe(false);
    expect(isWellFormedToken("abc")).toBe(false);
    expect(isWellFormedToken("x".repeat(42) + "!")).toBe(false);
  });
});
