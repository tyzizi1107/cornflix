"use client";

import { useEffect, useRef, useState } from "react";
import { CheckIcon, ChevronDownIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

export type StyledSelectOption = { value: string; label: string };

/** Menu déroulant cohérent, indépendant du style natif du navigateur. */
export function StyledSelect({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: StyledSelectOption[];
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className="flex h-[38px] min-w-0 items-center justify-between gap-4 rounded-lg border border-white/[0.1] bg-panel-2 px-3.5 text-left text-[13px] font-medium text-white/90 outline-none transition hover:border-white/20 hover:bg-[#28241c] focus:border-brand focus:ring-1 focus:ring-brand/40"
      >
        <span className="truncate">{selected?.label ?? label}</span>
        <ChevronDownIcon className={cn("h-3.5 w-3.5 shrink-0 text-white/55 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div
          role="listbox"
          aria-label={label}
          className="absolute left-0 top-full z-[220] mt-1.5 max-h-64 min-w-full overflow-y-auto rounded-lg border border-white/[0.12] bg-panel-2 p-1.5 text-white shadow-[0_18px_45px_-15px_rgba(0,0,0,.9)]"
        >
          {options.map((option) => {
            const active = value === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
                className={cn(
                  "flex min-h-9 w-full items-center justify-between gap-3 rounded-md px-2.5 text-left text-[13px] transition",
                  active ? "bg-brand text-white" : "text-white/85 hover:bg-white/[0.08] hover:text-white",
                )}
              >
                <span className="whitespace-nowrap">{option.label}</span>
                {active && <CheckIcon className="h-3.5 w-3.5 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
