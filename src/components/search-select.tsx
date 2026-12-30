"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CheckIcon, ChevronDownIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

type Props = {
  label: string;
  icon: ReactNode;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
};

export function SearchSelect({ label, icon, value, options, onChange }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const selected = Math.max(
    0,
    options.findIndex((item) => item.value === value),
  );

  useEffect(() => {
    if (!open) return;
    const node = menu.current;
    const dismiss = (event: Event) => {
      if (event.target !== node) node?.hidePopover();
    };
    window.addEventListener("resize", dismiss);
    document.addEventListener("scroll", dismiss, true);
    return () => {
      window.removeEventListener("resize", dismiss);
      document.removeEventListener("scroll", dismiss, true);
    };
  }, [open]);

  function close() {
    menu.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  }

  function show() {
    const node = menu.current!;
    const button = trigger.current!;
    const bounds = button.getBoundingClientRect();
    const width = Math.min(Math.max(222, bounds.width), window.innerWidth - 32);
    const above = bounds.top - 16;
    const below = window.innerHeight - bounds.bottom - 16;
    const flip = below < Math.min(256, options.length * 42 + 14) && above > below;
    Object.assign(node.style, {
      width: width + "px",
      left: Math.max(16, Math.min(bounds.left, window.innerWidth - width - 16)) + "px",
      maxHeight: Math.min(280, flip ? above : below) + "px",
      top: flip ? "auto" : bounds.bottom + 6 + "px",
      bottom: flip ? window.innerHeight - bounds.top + 6 + "px" : "auto",
    });
    node.showPopover();
    (node.children[selected] as HTMLElement)?.focus();
  }

  return (
    <div
      className="min-w-0"
      onKeyDown={(event) => {
        if (event.key === "Escape" && menu.current?.matches(":popover-open")) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
    >
      <button
        type="button"
        ref={trigger}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        aria-label={label + " · " + options[selected].label}
        popoverTarget={id}
        onClick={(event) => {
          event.preventDefault();
          if (menu.current?.matches(":popover-open")) close();
          else show();
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            show();
          }
        }}
        className={cn(
          "group flex h-12 w-full items-center gap-2 rounded-xl border px-3 text-left text-[13px] font-semibold transition focus-visible:outline-brand sm:gap-3",
          open || selected ? "border-brand bg-brand text-white" : "border-line bg-panel text-ink hover:border-brand",
        )}
      >
        <span className={cn("hidden shrink-0 sm:block", open || selected ? "text-white group-hover:text-brand" : "text-brand-2")}>{icon}</span>
        <span className="min-w-0 flex-1 truncate">
          {!value ? <><span className="sm:hidden">{label}</span><span className="hidden sm:inline">{options[selected].label}</span></> : options[selected].label}
        </span>
        <ChevronDownIcon
          className={cn(
            "size-4 shrink-0 transition-transform",
            open || selected ? "text-white group-hover:text-brand" : "text-muted group-hover:text-ink group-focus-visible:text-ink",
            open && "rotate-180",
          )}
        />
      </button>
      <div
        id={id}
        ref={menu}
        role="menu"
        aria-label={label}
        popover="auto"
        onToggle={(event) => setOpen(event.currentTarget.matches(":popover-open"))}
        onKeyDown={(event) => {
          const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
          const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
          if (event.key === "Tab") {
            close();
            return;
          }
          const targets: Record<string, number> = {
            ArrowDown: i + 1,
            ArrowUp: i - 1,
            Home: 0,
            End: buttons.length - 1,
          };
          if (Object.hasOwn(targets, event.key)) {
            event.preventDefault();
            buttons[(targets[event.key] + buttons.length) % buttons.length]?.focus();
          }
        }}
        className="fixed inset-auto m-0 overflow-y-auto overscroll-contain rounded-2xl border border-line bg-panel p-1.5 text-ink shadow-[0_16px_50px_rgba(0,0,0,.55)]"
      >
        {options.map((item) => (
          <button
            type="button"
            role="menuitemradio"
            aria-checked={item.value === value}
            key={item.value}
            tabIndex={-1}
            onClick={() => {
              close();
              onChange(item.value);
            }}
            className="flex min-h-10 w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium hover:bg-panel-2 focus-visible:bg-panel-2 focus-visible:outline-1 focus-visible:outline-brand/60 aria-checked:bg-brand aria-checked:text-white"
          >
            {item.label}
            {item.value === value && <CheckIcon className="size-4 shrink-0" />}
          </button>
        ))}
      </div>
    </div>
  );
}
