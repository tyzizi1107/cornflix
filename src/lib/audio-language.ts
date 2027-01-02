export function audioCode(code = "", label = "") {
  const raw = code.trim().toLowerCase().split(/[-_]/)[0];
  const name = (label || code).trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const aliases: Record<string, string> = { spa: "es", esp: "es", por: "pt", ger: "de", deu: "de", ita: "it", rus: "ru", kor: "ko", chi: "zh", zho: "zh", ara: "ar", hin: "hi", tur: "tr", pol: "pl", dut: "nl", nld: "nl" };
  if (aliases[raw]) return aliases[raw];
  if (["fr", "fra", "fre", "vf", "vff", "vfq"].includes(raw)) return "fr";
  if (["ja", "jpn"].includes(raw)) return "ja";
  if (raw === "eng") return "en";
  if (/^[a-z]{2,3}$/.test(raw) && !["und", "mul", "zxx", "unk"].includes(raw)) return raw;
  // Certains masters ajoutent un numéro, « Audio » ou le codec devant la langue.
  const detected = new Set<string>();
  if (/\b(francais|french|fr|fra|fre|vf[qf]?)\b/i.test(name)) detected.add("fr");
  if (/\b(japonais|japanese|jpn|ja)\b/i.test(name)) detected.add("ja");
  if (/\b(anglais|english|eng|en)\b/i.test(name)) detected.add("en");
  if (/\b(espagnol|espanol|spanish|castellano|latino|spa|es)\b/i.test(name)) detected.add("es");
  if (detected.size === 1) return [...detected][0]!;
  return "";
}

export function audioIndex(codes: string[], language: "vf" | "vostfr" | "vo", originalLanguage?: string) {
  const normalized = codes.map((code) => audioCode(code));
  if (language === "vf") return normalized.indexOf("fr");
  const original = audioCode(originalLanguage);
  if (original) return normalized.indexOf(original);
  return normalized.findIndex((code) => !!code && code !== "fr");
}

export function singleVersion(codes: string[]) {
  if (!codes.length || codes.some((code) => !audioCode(code))) return undefined;
  const french = audioIndex(codes, "vf") >= 0;
  const original = audioIndex(codes, "vostfr") >= 0;
  return french && original ? undefined : french ? "vf" : "vo";
}

/** Une piste inconnue en plus du japonais ne prouve pas un doublage. */
export function contradictsFrenchAudio(codes: string[]) {
  return audioIndex(codes, "vf") < 0 && audioIndex(codes, "vostfr") >= 0;
}

/** Une mention VO, MULTI ou SUB ne garantit pas de sous-titres français. */
export function declaredVersion(label: string): "vf" | "vostfr" | "vo" | null {
  const text = label.toLowerCase().replace(/_/g, " ");
  if (/\b(?:vost[ .-]?fr|sub[ .-]?fr|fr[ .-]?sub)\b/.test(text)) return "vostfr";
  if (/\b(?:vo|raw)\b/.test(text)) return "vo";
  if (/\b(?:vost|sub|subbed)\b/.test(text)) return null;
  if (/\b(?:vf[fq]?|truefrench|french|français|francais)\b/.test(text)) return "vf";
  return null;
}

/** Une piste étrangère seule ne prouve pas l’existence de sous-titres français. */
export function classifyVersion(declared: "vf" | "vostfr" | "vo", codes: string[], options: { needsTrackProof?: boolean; frenchSubtitles?: boolean; burnedInFrench?: boolean; originalLanguage?: string } = {}): "vf" | "vostfr" | "vo" | null {
  const hasFrench = audioIndex(codes, "vf") >= 0;
  const original = audioCode(options.originalLanguage);
  const hasForeign = original !== "fr" && audioIndex(codes, "vo", original) >= 0;
  // Une langue tierce (ex. espagnol pour une série anglaise) n'est pas la VO.
  if (original && !hasFrench && !hasForeign && codes.some(code => audioCode(code))) return null;
  if (declared === "vf" && hasFrench) return "vf";
  if (declared === "vo" && hasForeign && !options.burnedInFrench) return "vo";
  if (hasForeign) {
    if (options.burnedInFrench || options.frenchSubtitles ||
        (declared === "vostfr" && !options.needsTrackProof)) return "vostfr";
    return "vo";
  }
  if (hasFrench && (original || singleVersion(codes) === "vf")) return "vf";
  if (options.needsTrackProof) return null;
  return declared;
}

export function audioContradictsVersion(codes: string[], language: "vf" | "vostfr" | "vo", originalLanguage?: string) {
  if (language === "vf") return contradictsFrenchAudio(codes);
  if (audioCode(originalLanguage)) return audioIndex(codes, language, originalLanguage) < 0 && codes.some(code => audioCode(code));
  return singleVersion(codes) === "vf";
}

/** Une source HLS multipiste peut proposer plusieurs versions sans dupliquer le média. */
export function classifyVersions(declared: "vf" | "vostfr" | "vo", codes: string[], options: { needsTrackProof?: boolean; frenchSubtitles?: boolean; burnedInFrench?: boolean; selectableAudio?: boolean; originalLanguage?: string } = {}) {
  const primary = classifyVersion(declared, codes, options);
  if (!primary) return [];
  const versions = new Set([primary]);
  if (options.selectableAudio && audioCode(options.originalLanguage) !== "fr" && audioIndex(codes, "vf") >= 0 && audioIndex(codes, "vo", options.originalLanguage) >= 0) {
    versions.add("vf");
    if (!options.burnedInFrench && (declared !== "vostfr" || options.frenchSubtitles)) versions.add("vo");
    if (options.frenchSubtitles || options.burnedInFrench) versions.add("vostfr");
  }
  return [...versions];
}
