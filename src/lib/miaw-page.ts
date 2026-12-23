export function readPageData(html: string) {
  // Les fragments Next peuvent être coupés en plein milieu d’une carte.
  let data = "";
  for (const match of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
    try { data += JSON.parse(match[1]); } catch { /* fragment incomplet */ }
  }
  return data;
}
