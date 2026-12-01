import { describe, expect, it } from "vitest";
import { hashPassword, validateNewPassword, verifyDummyPassword, verifyPassword } from "@/lib/auth/password";

describe("contraseñas", () => {
  it("usa argon2id y verifica correctamente", async () => {
    const hash = await hashPassword("una-clave-larga-segura");
    expect(hash.startsWith("$argon2id$")).toBe(true);
    expect(hash).toContain("m=19456,t=2,p=1");
    expect(await verifyPassword(hash, "una-clave-larga-segura")).toBe(true);
    expect(await verifyPassword(hash, "otra-clave-larga-segura")).toBe(false);
  });

  it("un hash inválido no lanza: devuelve false", async () => {
    expect(await verifyPassword("no-es-un-hash", "x")).toBe(false);
  });

  it("la verificación ficticia siempre falla", async () => {
    expect(await verifyDummyPassword("cualquiera")).toBe(false);
  });

  it("valida contraseñas nuevas", () => {
    expect(validateNewPassword("corta")).toMatch(/al menos 8/);
    expect(validateNewPassword("1234567")).toMatch(/al menos 8/);
    expect(validateNewPassword("clave-08")).toBeNull();
    expect(validateNewPassword(" con-espacio-inicial")).toMatch(/espacios/);
    expect(validateNewPassword("x".repeat(129))).toMatch(/superar/);
    expect(validateNewPassword("una-clave-valida-123")).toBeNull();
  });
});
