import type { ButtonHTMLAttributes } from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

type ButtonVariant = "primary" | "secondary" | "outline" | "danger" | "ghost";
type ButtonSize = "md" | "sm";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-[#0E71EB] text-white hover:bg-[#0B5ED7] disabled:bg-[#EAECEF] disabled:text-[#8A9099] disabled:cursor-not-allowed",
  secondary:
    "bg-[#EBF3FE] text-[#0E71EB] hover:bg-[#DCEAFE] disabled:bg-[#EAECEF] disabled:text-[#8A9099]",
  outline:
    "bg-white text-[#131619] border border-[#CDD2D9] hover:bg-[#F7F8FA] disabled:opacity-50",
  danger:
    "bg-[#E02828] text-white hover:bg-[#C81E1E] disabled:opacity-50",
  ghost:
    "bg-transparent text-[#68687B] hover:bg-[#F2F4F7] hover:text-[#131619]",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  md: "h-[40px] px-4 text-[15px] rounded-[12px]",
  sm: "h-[32px] px-3 text-[13px] rounded-[8px]",
};

export function buttonClassNames({
  variant = "primary",
  size = "md",
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}): string {
  return twMerge(
    clsx(
      "inline-flex items-center justify-center gap-2 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0E71EB]/40 cursor-pointer",
      VARIANT_CLASSES[variant],
      SIZE_CLASSES[size],
      className
    )
  );
}

export function Button({
  variant = "primary",
  size = "md",
  className,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClassNames({ variant, size, className })}
      {...props}
    />
  );
}
