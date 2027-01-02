"use client";

import { createContext, useContext, type CSSProperties, type ReactNode } from "react";
import { type HomeCardDisplay } from "@/lib/card-display";

const DisplayContext = createContext<HomeCardDisplay | null>(null);
export function useHomeCardDisplay() { return useContext(DisplayContext); }

export function HomeCardDisplayScope({ display, children }: { display: HomeCardDisplay; children: ReactNode }) {
  const style = {
    "--home-card-width": `${display.width}px`,
    "--home-card-ratio": `${display.width} / ${display.height}`,
  } as CSSProperties;
  return <DisplayContext.Provider value={display}>
    <div className="empty:hidden" data-card-format={display.format} style={style}>{children}</div>
  </DisplayContext.Provider>;
}
