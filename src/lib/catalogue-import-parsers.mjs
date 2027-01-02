// Analyse de métadonnées publiques exclusivement : aucun lecteur, flux ou contenu média.
export function decodeText(value) {
  const entities = { amp:'&', quot:'"', apos:"'", lt:'<', gt:'>', nbsp:' ' };
  return String(value ?? '').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, entity) => {
    if (entity[0] !== '#') return entities[entity.toLowerCase()] ?? whole;
    const n = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2),16) : Number(entity.slice(1));
    return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
  }).replace(/\s+/g,' ').trim();
}
export function normalizeImportTitle(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
const slugOk = slug => /^[a-z0-9][a-z0-9._-]{0,179}$/i.test(slug ?? '');
const titleFromSlug = slug => slug.replace(/[-_]+/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
function miawPayload(html) {
  let rsc = '';
  for (const match of String(html).matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
    try { rsc += JSON.parse(match[1]); } catch {}
  }
  return rsc || String(html).replace(/\\"/g,'"').replace(/\\u0026/g,'&');
}
export function readMiawCataloguePage(html) {
  const text = miawPayload(html);
  const entries = new Map();
  for (const match of text.matchAll(/\{[^{}]{0,1800}"kind"\s*:\s*"(?:series|movie)"[^{}]{0,1800}\}/g)) {
    try {
      const row = JSON.parse(match[0]);
      if (!['series','movie'].includes(row.kind) || !Number.isSafeInteger(row.id) || row.id <= 0 || !slugOk(row.slug) || typeof row.title !== 'string' || !row.title.trim()) continue;
      const mediaType = row.kind === 'movie' ? 'movie' : 'tv';
      const entry = { source:'miaw', slug:row.slug, mediaType, tmdbId:row.id, title:decodeText(row.title), year:Number.isInteger(row.year)?row.year:null, titleKnown:true };
      entries.set(`${mediaType}:${row.slug}`,entry);
    } catch { /* objet RSC non JSON */ }
  }
  return [...entries.values()];
}
/** Seul le target de la fiche consultée prouve son identifiant. */
export function readMiawDetailId(html, mediaType) {
  const kind = mediaType === 'movie' ? 'movie' : 'series';
  const ids = new Set();
  for (const match of miawPayload(html).matchAll(/"target"\s*:\s*(\{[^{}]{1,1200}\})/g)) {
    try {
      const row = JSON.parse(match[1]);
      if (row.kind === kind && Number.isSafeInteger(row.tmdbId) && row.tmdbId > 0) ids.add(row.tmdbId);
    } catch {}
  }
  return ids.size === 1 ? [...ids][0] : null;
}
function attribute(tag,name) {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,'i').exec(tag);
  return decodeText(match?.[1] ?? match?.[2] ?? match?.[3] ?? '');
}
export function readAnimeSamaCards(html) {
  const cards = [...String(html).matchAll(/<div\b[^>]*>/gi)].filter(m => {
    const cls = attribute(m[0],'class').split(/\s+/);
    return cls.includes('as-carte') && cls.includes('as-carte-oeuvre');
  });
  const entries = [];
  for (let i=0;i<cards.length;i++) {
    const tag=cards[i][0], chunk=String(html).slice(cards[i].index,cards[i+1]?.index ?? html.length);
    const raw=attribute(tag,'data-url') || attribute(chunk,'data-url');
    const slug=/\/catalogue\/([a-z0-9._-]+)(?:\/|$)/i.exec('/'+raw.replace(/^\//,''))?.[1];
    if (!slugOk(slug)) continue;
    const scan=/as-badge-(?:scan|webtoon|webcomic)\b/i.test(chunk);
    const film=/as-badge-(?:film|movie)\b/i.test(chunk);
    const video=film || /as-badge-(?:anime|anim[eé]s?|series?|live[-_ ]?action|animation)\b/i.test(chunk);
    if(scan && !video) continue; // Le catalogue de mangas est importé séparément.
    const title=attribute(tag,'data-nom') || attribute(chunk,'data-nom');
    entries.push({source:'anime-sama',slug,mediaType:film?'movie':'tv',title:title||titleFromSlug(slug),titleKnown:Boolean(title),year:null});
  }
  return { entries, count:cards.length };
}
export function readCatalogueSitemap(xml, source, base, now=Date.now()) {
  const origin=new URL(base).origin;
  const urls=[], entries=[];
  const readLoc=block=>decodeText(/<loc>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]+?))\s*<\/loc>/i.exec(block)?.slice(1).find(Boolean));
  if(/<sitemapindex\b/i.test(xml)) {
    for(const block of xml.matchAll(/<sitemap\b[^>]*>[\s\S]*?<\/sitemap>/gi)) {
      try {const u=new URL(readLoc(block[0]),base); if(u.origin===origin) urls.push(u.href);}catch{}
    }
    return {valid:true,urls:[...new Set(urls)],entries};
  }
  if(!/<urlset\b/i.test(xml)) return {valid:false,urls,entries};
  for(const block of xml.matchAll(/<url\b[^>]*>[\s\S]*?<\/url>/gi)) {
    let url;try{url=new URL(readLoc(block[0]),base);}catch{continue;}
    if(url.origin!==origin)continue;
    const [kind,rawSlug,variant,lang,...rest]=url.pathname.split('/').filter(Boolean);
    let slug=rawSlug,mediaType,title,tmdbId;
    if(source==='dessinanime' && !variant && !rest.length && (kind==='tv'||kind==='movie')){
      try{slug=decodeURIComponent(rawSlug);}catch{continue;}
      if(!slug||slug.length>180||/[\s/\\?#]/.test(slug))continue;
      mediaType=kind==='movie'?'movie':'tv';
      const match=/^(\d+)(?:-|$)/.exec(slug);
      if(match){const id=Number(match[1]);if(Number.isSafeInteger(id)&&id>0)tmdbId=id;}
      title=titleFromSlug(match?slug.slice(match[0].length):slug);
    }else{
      if(!slugOk(slug)||rest.length)continue;
      if(source==='miaw' && !variant && /^(film|films|movie|movies|series)$/.test(kind)) mediaType=kind==='series'?'tv':'movie';
      else if(source==='anime-sama' && kind==='catalogue' && /^(?:saison|season|film|movie|oav|ova|kai|special|hs)[\w-]*$/i.test(variant??'') && /^(?:vf\d*|vostfr|vo|va)$/i.test(lang??'')) mediaType=/^(film|movie)/i.test(variant)?'movie':'tv';
      else continue;
      title=titleFromSlug(slug);
    }
    const ms=Date.parse(/<lastmod>\s*([^<]+)\s*<\/lastmod>/i.exec(block[0])?.[1]??'');
    entries.push({source,slug,mediaType,title,titleKnown:false,year:null,...(tmdbId?{tmdbId}:{}),...(Number.isFinite(ms)&&ms>0&&ms<=now?{sourceActivityAt:new Date(ms)}:{})});
  }
  return {valid:true,urls,entries};
}
/** Correspondance prudente : pas de rapprochement par simple mot ou popularité. */
export function pickTmdbMatch(entry, results) {
  const names=[...new Set([entry.title,entry.slug].map(normalizeImportTitle).filter(Boolean))];
  // Comparaison compacte : sans espaces, pour ignorer apostrophes et ponctuation
  // ("Maman jai rate lavion" = "Maman, j'ai raté l'avion !").
  const compact=new Set(names.map(name=>name.replace(/\s+/g,'')));
  const found=[];
  for(const item of results??[]) {
    if(!Number.isSafeInteger(item.id)||item.id<=0)continue;
    if(item.media_type && item.media_type!==entry.mediaType)continue;
    if(![item.name,item.title,item.original_name,item.original_title].some(name=>{const n=normalizeImportTitle(name);return names.includes(n)||compact.has(n.replace(/\s+/g,''));}))continue;
    const year=Number(String(item.first_air_date??item.release_date??'').slice(0,4));
    if(entry.year && year!==entry.year)continue;
    found.push(item.id);
  }
  const unique=[...new Set(found)];
  return unique.length===1?unique[0]:null;
}
