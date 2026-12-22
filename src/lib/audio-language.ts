export function audioCode(code = "", label = "") {
  const raw = code.trim().toLowerCase().split(/[-_]/)[0];
  const name = label.trim().toLowerCase();
  if (["fr", "fra", "fre", "vf", "vff", "vfq"].includes(raw)) return "fr";
  if (["ja", "jpn"].includes(raw)) return "ja";
  if (raw === "eng") return "en";
  if (/^[a-z]{2,3}$/.test(raw) && !["und", "mul", "zxx", "unk"].includes(raw)) return raw;
  if (/^(français|francais|french|fr|vf[qf]?)\b/i.test(name)) return "fr";
  if (/^(japonais|japanese|jpn|ja)\b/i.test(name)) return "ja";
  if (/^(anglais|english|eng|en)\b/i.test(name)) return "en";
  return "";
}

export function audioIndex(codes: string[], language: "vf" | "vostfr") {
  const normalized = codes.map((code) => audioCode(code));
  if (language === "vf") return normalized.indexOf("fr");
  return normalized.findIndex((code) => !!code && code !== "fr");
}

export function singleVersion(codes: string[]) {
  if (!codes.length || codes.some((code) => !audioCode(code))) return undefined;
  const french = audioIndex(codes, "vf") >= 0;
  const original = audioIndex(codes, "vostfr") >= 0;
  return french && original ? undefined : french ? "vf" : "vostfr";
}

/** Une piste inconnue en plus du japonais ne prouve pas un doublage. */
export function contradictsFrenchAudio(codes: string[]) {
  return audioIndex(codes, "vf") < 0 && audioIndex(codes, "vostfr") >= 0;
}

/** Une mention VO, MULTI ou SUB ne garantit pas de sous-titres français. */
export function declaredVersion(label: string): "vf" | "vostfr" | null {
  const text = label.toLowerCase().replace(/_/g, " ");
  if (/\b(?:vost[ .-]?fr|sub[ .-]?fr|fr[ .-]?sub)\b/.test(text)) return "vostfr";
  if (/\b(?:vo|vost|sub|subbed|raw)\b/.test(text)) return null;
  if (/\b(?:vf[fq]?|truefrench|french|français|francais)\b/.test(text)) return "vf";
  return null;
}
