"use client";

import { useId, useState, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { centsToPesosInput, parsePesosToCents } from "@/lib/money";

export const inputClass =
  "block h-11 w-full rounded-control border border-border bg-surface-2 px-3 text-sm text-fg placeholder:text-subtle focus:border-brand focus:outline-none disabled:opacity-60";

function FieldShell({ label, error, hint, htmlFor, children }: { label: string; error?: string; hint?: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${htmlFor}-error`} className="mt-1 text-xs text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1 text-xs text-subtle">{hint}</p>
      ) : null}
    </div>
  );
}

export function TextField({ label, error, hint, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string }) {
  const id = useId();
  return (
    <FieldShell label={label} error={error} hint={hint} htmlFor={id}>
      <input id={id} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} className={inputClass} {...props} />
    </FieldShell>
  );
}

export function TextAreaField({ label, error, hint, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; error?: string; hint?: string }) {
  const id = useId();
  return (
    <FieldShell label={label} error={error} hint={hint} htmlFor={id}>
      <textarea
        id={id}
        aria-invalid={Boolean(error)}
        rows={3}
        className={`${inputClass} h-auto py-2.5 leading-relaxed`}
        {...props}
      />
    </FieldShell>
  );
}

export function SelectField({
  label,
  error,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string; error?: string }) {
  const id = useId();
  return (
    <FieldShell label={label} error={error} htmlFor={id}>
      <select id={id} aria-invalid={Boolean(error)} className={inputClass} {...props}>
        {children}
      </select>
    </FieldShell>
  );
}

/**
 * Campo de importe: el usuario escribe pesos con formato argentino ("8.500" o "8.500,50")
 * y el componente entrega centavos enteros (o null si el texto es inválido).
 */
export function MoneyInput({
  valueCents,
  onChange,
  disabled,
  ariaLabel,
  invalid,
}: {
  valueCents: number | null;
  onChange: (cents: number | null) => void;
  disabled?: boolean;
  ariaLabel: string;
  invalid?: boolean;
}) {
  const [text, setText] = useState(valueCents === null ? "" : centsToPesosInput(valueCents));
  const parsed = text.trim() === "" ? null : parsePesosToCents(text);
  const showInvalid = invalid || (text.trim() !== "" && parsed === null);
  return (
    <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted">$</span>
      <input
        inputMode="decimal"
        aria-label={ariaLabel}
        aria-invalid={showInvalid}
        disabled={disabled}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          onChange(event.target.value.trim() === "" ? null : parsePesosToCents(event.target.value));
        }}
        onBlur={() => parsed !== null && setText(centsToPesosInput(parsed))}
        className={`${inputClass} tabular pl-7 ${showInvalid ? "border-danger" : ""}`}
        placeholder="0"
      />
    </div>
  );
}

export function Toggle({
  label,
  checked,
  onChange,
  disabled,
  description,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  description?: string;
}) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-center justify-between gap-4">
      <label htmlFor={id} className="text-sm">
        <span className="font-medium">{label}</span>
        {description && <span className="block text-xs text-subtle">{description}</span>}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-50 ${checked ? "bg-brand" : "bg-surface-3"}`}
      >
        <span className={`absolute top-1 size-5 rounded-full bg-white shadow transition-all ${checked ? "left-6" : "left-1"}`} />
      </button>
    </div>
  );
}
