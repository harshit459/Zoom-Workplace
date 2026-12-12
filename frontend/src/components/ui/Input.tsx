import type { InputHTMLAttributes } from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function Input({
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={twMerge(
        clsx(
          "h-[40px] w-full rounded-[12px] border border-[#CDD2D9] bg-white px-3.5 text-[15px] text-[#131619] placeholder:text-[#8A9099] transition-colors focus:border-[#0E71EB] focus:outline-none focus:ring-2 focus:ring-[#0E71EB]/20 disabled:bg-[#F7F8FA] disabled:text-[#8A9099]",
          className
        )
      )}
      {...props}
    />
  );
}
