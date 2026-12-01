import { describe, expect, it } from "vitest";
import { validateNewPassword } from "@/lib/auth/password";
import { generateTemporaryPassword } from "@/lib/auth/temporary-password";

describe("contraseña provisoria", () => {
  it("tiene 4 grupos legibles, cumple la política y no se repite", () => {
    const samples = Array.from({ length: 200 }, generateTemporaryPassword);
    for (const password of samples) {
      expect(password).toMatch(/^[a-hjkmnp-z2-9]{4}(-[a-hjkmnp-z2-9]{4}){3}$/);
      expect(validateNewPassword(password)).toBeNull();
    }
    expect(new Set(samples).size).toBe(samples.length);
  });
});
