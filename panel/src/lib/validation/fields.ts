import { Errors } from "@/lib/errors";
import { MAX_PRICE_CENTS } from "@/lib/money";

/**
 * Validación de entrada sin dependencias. Acumula errores por campo y al final
 * lanza un único 422 VALIDATION_ERROR con `details.fields`.
 */
export class FieldValidator {
  private readonly errors: Record<string, string> = {};

  constructor(private readonly source: Record<string, unknown>) {}

  static from(body: unknown): FieldValidator {
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw Errors.badRequest();
    return new FieldValidator(body as Record<string, unknown>);
  }

  fail(field: string, message: string): void {
    this.errors[field] ??= message;
  }

  get hasErrors(): boolean {
    return Object.keys(this.errors).length > 0;
  }

  /** Lanza 422 si hubo errores. */
  done(): void {
    if (this.hasErrors) throw Errors.validation(this.errors);
  }

  raw(field: string): unknown {
    return this.source[field];
  }

  string(field: string, options: { label: string; max: number; min?: number; optional?: boolean }): string {
    const value = this.source[field];
    if (value === undefined || value === null) {
      if (options.optional) return "";
      this.fail(field, `${options.label} es obligatorio.`);
      return "";
    }
    if (typeof value !== "string") {
      this.fail(field, `${options.label} no es válido.`);
      return "";
    }
    const trimmed = value.trim();
    const min = options.min ?? (options.optional ? 0 : 1);
    if (trimmed.length < min) this.fail(field, min <= 1 ? `${options.label} es obligatorio.` : `${options.label} debe tener al menos ${min} caracteres.`);
    else if (trimmed.length > options.max) this.fail(field, `${options.label} no puede superar ${options.max} caracteres.`);
    return trimmed;
  }

  boolean(field: string, fallback: boolean): boolean {
    const value = this.source[field];
    if (value === undefined) return fallback;
    if (typeof value !== "boolean") {
      this.fail(field, "Valor inválido.");
      return fallback;
    }
    return value;
  }

  /** Importe en centavos (entero, no negativo, con tope). */
  cents(field: string, label: string): number {
    return validateCents(this.source[field], field, label, this);
  }

  id(field: string, label: string, options: { optional?: boolean } = {}): number | null {
    const value = this.source[field];
    if ((value === undefined || value === null) && options.optional) return null;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
      this.fail(field, `${label} no es válido.`);
      return null;
    }
    return value;
  }

  integer(field: string, label: string, options: { min: number; max: number; fallback?: number }): number {
    const value = this.source[field];
    if (value === undefined && options.fallback !== undefined) return options.fallback;
    if (typeof value !== "number" || !Number.isInteger(value) || value < options.min || value > options.max) {
      this.fail(field, `${label} debe ser un número entre ${options.min} y ${options.max}.`);
      return options.fallback ?? options.min;
    }
    return value;
  }

  array(field: string, options: { max: number; label: string }): unknown[] {
    const value = this.source[field];
    if (value === undefined) return [];
    if (!Array.isArray(value)) {
      this.fail(field, `${options.label} no es válido.`);
      return [];
    }
    if (value.length > options.max) this.fail(field, `Máximo ${options.max} ${options.label.toLowerCase()}.`);
    return value.slice(0, options.max);
  }

  /** Validador para un objeto anidado (p. ej. `variants.0`), que reporta errores con prefijo. */
  nested(field: string, value: unknown): FieldValidator {
    const child = new FieldValidator(typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});
    const parentFail = this.fail.bind(this);
    child.fail = (name, message) => parentFail(`${field}.${name}`, message);
    if (typeof value !== "object" || value === null) parentFail(field, "Elemento inválido.");
    return child;
  }
}

export function validateCents(value: unknown, field: string, label: string, validator: FieldValidator): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > MAX_PRICE_CENTS) {
    validator.fail(field, `${label} debe ser un importe válido.`);
    return 0;
  }
  return value;
}

/** Valida un id numérico de ruta ("/api/products/12"). */
export function parseRouteId(value: string | string[] | undefined): number {
  const id = Number(Array.isArray(value) ? value[0] : value);
  if (!Number.isSafeInteger(id) || id <= 0) throw Errors.notFound();
  return id;
}
