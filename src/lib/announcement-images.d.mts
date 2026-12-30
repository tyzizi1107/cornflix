import type { AnnouncementImageDoc } from "./db-types";
export const MAX_IMAGES: number;
export const MAX_FILE_BYTES: number;
export const MAX_TOTAL_BYTES: number;
export class AnnouncementImageError extends Error {}
export class AnnouncementRequestError extends Error { status:number; }
export function readAnnouncementRequest(request:Request):Promise<Record<string,unknown>>;
export function prepareAnnouncementImages(input:unknown,current?:AnnouncementImageDoc[]):Promise<AnnouncementImageDoc[]|undefined>;
