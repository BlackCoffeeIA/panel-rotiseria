import { describe, expect, it } from "vitest";
import { isInternalTokenValid } from "@/lib/auth/internal";

const TOKEN = "a".repeat(40);

describe("token interno bot → panel", () => {
  it("acepta solo el token configurado con esquema Bearer", () => {
    expect(isInternalTokenValid(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(isInternalTokenValid(`Bearer ${TOKEN}x`, TOKEN)).toBe(false);
    expect(isInternalTokenValid(TOKEN, TOKEN)).toBe(false);
    expect(isInternalTokenValid(null, TOKEN)).toBe(false);
  });

  it("sin token configurado o con uno corto, el canal queda cerrado", () => {
    expect(isInternalTokenValid("Bearer x", undefined)).toBe(false);
    expect(isInternalTokenValid("Bearer corto", "corto")).toBe(false);
    expect(isInternalTokenValid("Bearer ", "")).toBe(false);
  });
});
