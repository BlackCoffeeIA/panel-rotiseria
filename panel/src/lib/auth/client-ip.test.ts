import { describe, expect, it } from "vitest";
import { clientIpFromHeaders } from "./client-ip";

describe("dirección del cliente", () => {
  it("usa la última entrada de X-Forwarded-For (la que agrega el proxy), no la que inventa el cliente", () => {
    expect(clientIpFromHeaders("1.1.1.1, 203.0.113.7", null)).toBe("203.0.113.7");
    expect(clientIpFromHeaders("203.0.113.7", null)).toBe("203.0.113.7");
    expect(clientIpFromHeaders("203.0.113.7, ", null)).toBe("203.0.113.7");
  });

  it("sin X-Forwarded-For usa X-Real-IP; sin ninguno, 'unknown'; nunca más de 64 caracteres", () => {
    expect(clientIpFromHeaders(null, "198.51.100.2")).toBe("198.51.100.2");
    expect(clientIpFromHeaders(null, null)).toBe("unknown");
    expect(clientIpFromHeaders("x".repeat(200), null)).toHaveLength(64);
  });
});
