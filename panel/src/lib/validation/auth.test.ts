import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import { parseLoginInput } from "@/lib/validation/auth";

function errorOf(fn: () => unknown): AppError {
  try {
    fn();
  } catch (error) {
    return error as AppError;
  }
  throw new Error("se esperaba un error");
}

describe("validación de login", () => {
  it("normaliza el usuario", () => {
    expect(parseLoginInput({ username: "  Admin ", password: "x" })).toEqual({ username: "admin", password: "x" });
  });

  it("rechaza cuerpos inválidos con 400", () => {
    expect(errorOf(() => parseLoginInput(null)).status).toBe(400);
    expect(errorOf(() => parseLoginInput("texto")).status).toBe(400);
  });

  it("informa campos faltantes con 422", () => {
    const error = errorOf(() => parseLoginInput({ username: "", password: "" }));
    expect(error.status).toBe(422);
    expect(Object.keys((error.details?.fields ?? {}) as object).sort()).toEqual(["password", "username"]);
  });

  it("limita longitudes", () => {
    expect(errorOf(() => parseLoginInput({ username: "a".repeat(65), password: "x" })).status).toBe(422);
    expect(errorOf(() => parseLoginInput({ username: "a", password: "x".repeat(257) })).status).toBe(422);
  });
});
