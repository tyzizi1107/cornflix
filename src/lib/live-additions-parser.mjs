import { decodeText, readMiawCataloguePage } from "./catalogue-import-parsers.mjs";

const attribute = (tag, name) => decodeText(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find(v => v !== undefined));
const slugOk = slug => /^[a-z0-9][a-z0-9._-]{0,179}$/i.test(slug ?? "");

// Limit parsing to the named container. The rest of the homepage includes
// scheduled releases, episode updates and recommendations: none are new works.
function section(html, tag, predicate) {
  const pattern = new RegExp(`<\\/?${tag}\\b[^>]*>`, "gi");
  let start = -1, level = 0;
  for (const match of html.matchAll(pattern)) {
    if (start < 0) {
      if (!match[0].startsWith("</") && predicate(match[0])) { start = match.index + match[0].length; level = 1; }
    } else {
      level += match[0].startsWith("</") ? -1 : 1;
      if (level === 0) return html.slice(start, match.index);
    }
  }
  return null;
}

function safePoster(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && ["image.tmdb.org","raw.githubusercontent.com","cdn.jsdelivr.net"].includes(url.hostname) ? url.href : null;
  } catch { return null; }
}

export function readAnimeSamaRecent(html) {
  const content = section(String(html), "div", tag => attribute(tag,"id") === "containerSorties");
  if (content === null) return null;
  const cards = [...content.matchAll(/<div\b[^>]*>/gi)].filter(m => attribute(m[0],"class").split(/\s+/).includes("as-carte-oeuvre"));
  const result = [];
  for (let i=0;i<cards.length;i++) {
    const tag=cards[i][0], chunk=content.slice(cards[i].index, cards[i+1]?.index ?? content.length);
    const slug=/^\/catalogue\/([a-z0-9._-]+)\/?$/i.exec(attribute(tag,"data-url"))?.[1];
    const title=attribute(tag,"data-nom");
    if (!slugOk(slug) || !title) continue;
    const poster=safePoster(attribute(tag,"data-img"));
    const manga=/as-badge-(?:scan|webtoon|webcomic)\b/i.test(chunk);
    const movie=/as-badge-(?:film|movie)\b/i.test(chunk);
    const video=movie || /as-badge-(?:anime|anim[eé]s?|series?|live[-_ ]?action|animation)\b/i.test(chunk);
    const mangaType=/as-badge-web(?:toon|comic)\b/i.test(chunk) ? (/\bWebcomic\b/i.test(chunk)?"Webcomic":"Webtoon") : "Scan";
    const langs=[...new Set([...chunk.matchAll(/<img\b[^>]*>/gi)].map(m=>attribute(m[0],"alt").toLowerCase()).filter(lang=>["vf","va","vo"].includes(lang)))];
    if (video) result.push({source:"anime-sama",slug,title,poster,kind:"video",mediaType:movie?"movie":"tv",year:null});
    if (manga) result.push({source:"anime-sama",slug,title,poster,kind:"manga",mangaType,langs});
  }
  return result.length ? result : null;
}

export function readMiawRecent(html) {
  const content=section(String(html),"section",tag=>attribute(tag,"aria-labelledby")==="added-title");
  if(content===null)return null;
  const metadata=new Map(readMiawCataloguePage(html).map(row=>[`${row.mediaType}:${row.slug}`,row]));
  const result=[];
  const links=[...content.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/gi)];
  for(const match of links){
    const tag=match[0].slice(0,match[0].indexOf(">")+1);
    const path=/^\/(film|films|movie|movies|series)\/([a-z0-9._-]+)\/?$/i.exec(attribute(tag,"href"));
    if(!path || !slugOk(path[2]))continue;
    const mediaType=path[1]==="series"?"tv":"movie",slug=path[2];
    const row=metadata.get(`${mediaType}:${slug}`);
    const title=row?.title || decodeText(/<p\b[^>]*class="[^"]*\bcard-title\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(match[0])?.[1]?.replace(/<[^>]+>/g,""));
    if(!title)continue;
    const poster=safePoster(attribute(/<img\b[^>]*>/i.exec(match[0])?.[0]??"","src"));
    result.push({source:"miaw",slug,title,poster,kind:"video",mediaType,year:row?.year??null,tmdbId:row?.tmdbId});
  }
  return result.length?result:null;
}

export const feedKey = item => `${item.source}:${item.kind}:${item.mediaType??""}:${item.slug}`;

/** Date de détection, pas une date de publication inventée. Le premier relevé
 * ne possède aucun horodatage : seul son ordre d'origine est certain. */
export function updateRecentFeed(previous, incoming, now) {
  if(!incoming?.length)return previous??[];
  const known=new Map((previous??[]).map(item=>[feedKey(item),item.detectedAt]));
  const seen=new Set();
  return incoming.flatMap(item=>{
    const key=feedKey(item);
    if(seen.has(key))return [];
    seen.add(key);
    return [{...item,detectedAt:known.get(key)??(previous?.length?now:0)}];
  });
}

/** Respecte l'ordre de chaque rail, priorise les nouveautés détectées, alterne
 * les deux sources à égalité lorsque leurs dates exactes sont inconnues. */
export function mergeRecentFeeds(animeSama,miaw) {
  const queues=[[...animeSama],[...miaw]],result=[];
  let turn=0;
  while(queues.some(queue=>queue.length)){
    const a=queues[0][0],b=queues[1][0];
    const next=!a?1:!b?0:a.detectedAt>b.detectedAt?0:b.detectedAt>a.detectedAt?1:turn;
    result.push(queues[next].shift());
    turn=1-next;
  }
  return result;
}

/** Trie strictement par date d'ajout à CornFlix, du plus récent au plus ancien. */
export function orderRecentAdditions(entries, limit = 16) {
  const sorted = [...entries].sort((a, b) => (b.detectedAt ?? 0) - (a.detectedAt ?? 0));
  return sorted.slice(0, Math.max(0, limit));
}

/** Équilibre les cartes réellement affichables, après filtrage des fiches
 * absentes et des doublons. Chaque source avance à un rythme proportionnel
 * à sa taille, sans changer l'ordre de ses cartes à date de détection égale. */
export function mixVisibleAdditions(entries) {
  const groups = new Map();
  for (const entry of entries) {
    if (!groups.has(entry.source)) groups.set(entry.source, []);
    groups.get(entry.source).push(entry);
  }
  const queues = [...groups.values()].map(items => ({
    items: items.sort((a,b) => b.detectedAt-a.detectedAt), index: 0,
  }));
  const result = [];
  while (result.length < entries.length) {
    const available = queues.filter(q => q.index < q.items.length);
    const recent = (a,b) => b.items[b.index].detectedAt-a.items[a.index].detectedAt;
    available.sort((a,b) => {
      if (!result.length) return recent(a,b) || b.items.length-a.items.length;
      return (a.index+.5)/a.items.length-(b.index+.5)/b.items.length || recent(a,b);
    });
    const queue = available[0];
    result.push(queue.items[queue.index++]);
  }
  return result;
}
