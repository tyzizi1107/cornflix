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

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let beforePrevious: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      // Deux lettres voisines inversées (« narotu » pour « naruto ») : une seule faute.
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        current[j] = Math.min(current[j], beforePrevious[j - 2] + 1);
      }
    }
    beforePrevious = previous;
    previous = current;
  }
  return previous[b.length];
}

function editSimilarity(a: string, b: string): number {
  const max = Math.max(a.length, b.length);
  if (!max) return 0;
  if (Math.abs(a.length - b.length) / max > 0.6) return 0;
  return 1 - editDistance(a, b) / max;
}

/**
 * Proximité de deux titres, de 0 à 1.
 * 1 = identique ; à partir d'environ 0,72 = nom probablement le même
 * malgré une faute de frappe, un accent ou un mot légèrement différent.
 */
export function titleSimilarity(query: string, candidate: string): number {
  return normalizedTitleSimilarity(normalizeTitle(query), normalizeTitle(candidate));
}

/** Même calcul, pour deux titres déjà normalisés par `normalizeTitle` (index en cache). */
export function normalizedTitleSimilarity(left: string, right: string): number {
  if (!left || !right) return 0;
  if (left === right) return 1;
  const compactLeft = left.replaceAll(" ", "");
  const compactRight = right.replaceAll(" ", "");
  if (compactLeft === compactRight) return 0.99;
  const whole = editSimilarity(compactLeft, compactRight);
  const leftWords = left.split(" ");
  const rightWords = right.split(" ");
  const used = new Set<number>();
  let matched = 0;
  let total = 0;
  for (const word of leftWords) {
    total += word.length;
    let best = 0;
    let bestIndex = -1;
    for (let index = 0; index < rightWords.length; index++) {
      if (used.has(index)) continue;
      const other = rightWords[index];
      const score = word === other ? 1 : editSimilarity(word, other);
      if (score > best) {
        best = score;
        bestIndex = index;
      }
    }
    if (best >= 0.5 && bestIndex >= 0) {
      used.add(bestIndex);
      matched += word.length * best;
    }
  }
  let extra = 0;
  for (let index = 0; index < rightWords.length; index++) {
    if (!used.has(index)) extra += rightWords[index].length;
  }
  const words = total ? matched / (total + extra * 0.35) : 0;
  return Math.max(whole, Math.min(1, words));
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
