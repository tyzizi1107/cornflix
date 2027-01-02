export type ImportSource = "miaw" | "anime-sama" | "dessinanime";
export type SourceEntry = {source:ImportSource;slug:string;mediaType:"tv"|"movie";title:string;titleKnown:boolean;year:number|null;tmdbId?:number;sourceActivityAt?:Date};
export function decodeText(value:unknown):string;
export function normalizeImportTitle(value:unknown):string;
export function readMiawCataloguePage(html:string):SourceEntry[];
export function readMiawDetailId(html:string,mediaType:SourceEntry["mediaType"]):number|null;
export function readAnimeSamaCards(html:string):{entries:SourceEntry[];count:number};
export function readCatalogueSitemap(xml:string,source:ImportSource,base:string,now?:number):{valid:boolean;urls:string[];entries:SourceEntry[]};
export function pickTmdbMatch(entry:SourceEntry,results:unknown[]):number|null;
