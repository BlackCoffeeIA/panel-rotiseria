import type { ButtonHTMLAttributes } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";

type Variant = "primary" | "secondary" | "ghost" | "danger";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-brand text-white hover:bg-brand-strong",
  secondary: "border border-border bg-surface-2 text-fg hover:bg-surface-3",
  ghost: "text-muted hover:bg-surface-2 hover:text-fg",
  danger: "bg-danger text-white hover:bg-danger/85",
};

/** Botón propio. Altura mínima 44 px (objetivo táctil). */
export function Button({
  variant = "secondary",
  icon,
  size = "md",
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; icon?: IconName; size?: "md" | "lg" }) {
  return (
    <button
      type="button"
      {...props}
      className={[
        "inline-flex items-center justify-center gap-2 rounded-control font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        size === "lg" ? "h-12 px-5 text-base" : "h-11 px-4 text-sm",
        VARIANTS[variant],
        className,
      ].join(" ")}
    >
      {icon && <Icon name={icon} size={18} className="shrink-0" />}
      {children}
    </button>
  );
}
