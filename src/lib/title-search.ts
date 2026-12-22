type Title = { titre: string; autresNoms: string[]; date: string };

export function normalizeTitle(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// Une inversion, une substitution ou une lettre manquante sur un titre entier.
function closeTitle(a: string, b: string) {
  if (a.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length)
    return a.slice(i + Number(a.length > b.length)) === b.slice(i + Number(b.length > a.length));
  return (
    a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  );
}

const names = new WeakMap<Title, string[]>();

/** Même ordre de pertinence dans la recherche rapide et le catalogue. */
export function titleMatcher(query: string) {
  const text = normalizeTitle(query);
  const compact = text.replaceAll(" ", "");
  const words = text.split(" ");
  return (item: Title) => {
    if (!text) return 0;
    let titles = names.get(item);
    if (!titles) {
      titles = [item.titre, ...item.autresNoms].filter(Boolean).map(normalizeTitle);
      const initials = titles.flatMap(name => {
        const parts = name.split(" ");
        return parts.length >= 3 ? [parts.map(part => part[0]).join("")] : [];
      });
      titles = [...new Set([...titles, ...initials])];
      names.set(item, titles);
    }
    let best = 0;
    for (const [index, title] of titles.entries()) {
      const joined = title.replaceAll(" ", "");
      const terms = title + " " + (item.date || "").slice(0, 4);
      const score =
        title === text
          ? 100
          : joined === compact
            ? 95
            : title.startsWith(text + " ")
              ? 85
              : title.startsWith(text)
                ? 80
                : (" " + title).includes(" " + text)
                  ? 75
                  : joined.includes(compact)
                    ? 65
                    : words.every((word) => terms.includes(word))
                      ? 50
                      : closeTitle(compact, joined)
                        ? 40
                        : 0;
      best = Math.max(best, score - (index ? 5 : 0));
    }
    return best;
  };
}
