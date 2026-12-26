export type MangaReadingMode = "book" | "slide" | "scroll";

export function parseMangaReadingMode(value?: string): MangaReadingMode {
  return value === "slide" || value === "scroll" ? value : "book";
}

/** Première page seule, puis doubles pages de gauche à droite. */
export function getReadingSpread(page: number, total: number, double: boolean): number[] {
  const current = Math.max(1, Math.min(total, page));
  if (!double || current === 1) return [current];
  const first = current % 2 === 0 ? current : current - 1;
  return first < total ? [first, first + 1] : [first];
}

export type MangaKeyboardAction = MangaReadingMode | "previous-page" | "next-page" | "first-page" | "last-page" | "previous-chapter" | "next-chapter";

export function getMangaKeyboardAction(key: string, shift = false): MangaKeyboardAction | null {
  if (shift) return key === " " ? "previous-page" : null;
  switch (key.toLowerCase()) {
    case "arrowleft":
    case "pageup": return "previous-page";
    case "arrowright":
    case "pagedown":
    case " ": return "next-page";
    case "home": return "first-page";
    case "end": return "last-page";
    case "p": return "previous-chapter";
    case "n": return "next-chapter";
    case "1": return "book";
    case "2": return "slide";
    case "3": return "scroll";
    default: return null;
  }
}
