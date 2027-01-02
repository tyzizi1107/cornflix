import type { HomeSectionId } from "./home-sections";

export type CardFormat = "portrait" | "landscape";
export type HomeCardDisplay = { format: CardFormat; width: number; height: number };
export const CARD_DIMENSION_LIMITS = { width: [120, 640], height: [90, 720] } as const;
export const CARD_DEFAULTS: Record<CardFormat, HomeCardDisplay> = {
  portrait: { format: "portrait", width: 250, height: 375 },
  landscape: { format: "landscape", width: 440, height: 248 },
};

export function defaultCardDisplay(id?: HomeSectionId): HomeCardDisplay {
  return CARD_DEFAULTS[id === "continueWatching" || id === "promo" ? "landscape" : "portrait"];
}

export function parseCardDisplay(value: unknown): HomeCardDisplay | null {
  if (!value || typeof value !== "object") return null;
  const { format, width, height } = value as Partial<HomeCardDisplay>;
  if (format !== "portrait" && format !== "landscape") return null;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width! < CARD_DIMENSION_LIMITS.width[0] || width! > CARD_DIMENSION_LIMITS.width[1] || height! < CARD_DIMENSION_LIMITS.height[0] || height! > CARD_DIMENSION_LIMITS.height[1]) return null;
  return { format, width: width!, height: height! };
}

export function resolveCardDisplay(id?: HomeSectionId, value?: unknown): HomeCardDisplay {
  return parseCardDisplay(value) ?? defaultCardDisplay(id);
}

