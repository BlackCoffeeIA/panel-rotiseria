import { describe, expect, it } from "vitest";
import { isLanSameOrigin, isOriginAllowed } from "@/lib/auth/origin";

const allowed = ["http://localhost:3001", "https://panel.ejemplo.com"];

describe("verificación de Origin", () => {
  it("permite métodos seguros sin Origin", () => {
    expect(isOriginAllowed("GET", null, allowed)).toBe(true);
    expect(isOriginAllowed("HEAD", null, allowed)).toBe(true);
  });

  it("exige Origin permitido en mutaciones", () => {
    expect(isOriginAllowed("POST", "http://localhost:3001", allowed)).toBe(true);
    expect(isOriginAllowed("PATCH", "https://panel.ejemplo.com/", allowed)).toBe(true);
    expect(isOriginAllowed("POST", null, allowed)).toBe(false);
    expect(isOriginAllowed("POST", "https://evil.com", allowed)).toBe(false);
    expect(isOriginAllowed("DELETE", "http://localhost:3000", allowed)).toBe(false);
  });

  it("sin orígenes configurados rechaza toda mutación", () => {
    expect(isOriginAllowed("POST", "http://localhost:3001", [])).toBe(false);
  });
});

describe("mismo origen en la red del local", () => {
  it("acepta una IP privada igual al Host", () => {
    expect(isLanSameOrigin("http://192.168.0.10:3000", "192.168.0.10:3000")).toBe(true);
    expect(isLanSameOrigin("http://10.0.0.5:3000", "10.0.0.5:3000")).toBe(true);
    expect(isLanSameOrigin("http://172.20.1.2:3000/", "172.20.1.2:3000")).toBe(true);
  });

  it("rechaza nombres, IPs públicas y orígenes distintos del Host", () => {
    expect(isLanSameOrigin("http://rotiseria.local:3000", "rotiseria.local:3000")).toBe(false);
    expect(isLanSameOrigin("http://evil.com:3000", "evil.com:3000")).toBe(false);
    expect(isLanSameOrigin("http://8.8.8.8:3000", "8.8.8.8:3000")).toBe(false);
    expect(isLanSameOrigin("http://172.32.0.1:3000", "172.32.0.1:3000")).toBe(false);
    expect(isLanSameOrigin("http://192.168.0.10:3000", "192.168.0.11:3000")).toBe(false);
    expect(isLanSameOrigin("http://192.168.0.10:3001", "192.168.0.10:3000")).toBe(false);
    expect(isLanSameOrigin("http://192.168.0.010:3000", "192.168.0.010:3000")).toBe(false);
    expect(isLanSameOrigin("http://192.168.0.10:3000", null)).toBe(false);
    expect(isLanSameOrigin(null, "192.168.0.10:3000")).toBe(false);
    expect(isLanSameOrigin("null", "192.168.0.10:3000")).toBe(false);
  });
});
