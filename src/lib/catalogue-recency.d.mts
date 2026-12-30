export function activityTimestamp(value:unknown,now?:number):number;
export function latestActivity(values:unknown[],now?:number):string|null;
export function sortCatalogueRecency<T extends {id:string;sourceUpdated?:string|null}>(entries:T[],now?:number):T[];
export function recentCatalogueEntries<T extends {id:string;sourceUpdated?:string|null}>(entries:T[],limit:number,now?:number):T[];
