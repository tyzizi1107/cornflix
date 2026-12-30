import { randomUUID } from "node:crypto";
import { Binary } from "mongodb";
import sharp from "sharp";

export const MAX_IMAGES = 4;
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 3 * 1024 * 1024;
const MAX_REQUEST_BYTES = 4 * 1024 * 1024 + 128 * 1024;
export class AnnouncementImageError extends Error {}
export class AnnouncementRequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** Limite la taille réellement lue, même en l'absence de Content-Length. */
export async function readAnnouncementRequest(request) {
  if (Number(request.headers.get("content-length")) > MAX_REQUEST_BYTES)
    throw new AnnouncementRequestError(413, "Les images jointes sont trop volumineuses.");
  if (!request.body) throw new AnnouncementRequestError(400, "Requête vide.");
  const reader = request.body.getReader();
  let total = 0;
  const chunks = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_REQUEST_BYTES) throw new AnnouncementRequestError(413, "Les images jointes sont trop volumineuses.");
      chunks.push(Buffer.from(value));
    }
    const result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error();
    return result;
  } catch (error) {
    if (error instanceof AnnouncementRequestError) throw error;
    throw new AnnouncementRequestError(400, "Requête JSON invalide.");
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

/** Uniquement des octets validés et réencodés, jamais une URL ou un SVG fourni par le client. */
export async function prepareAnnouncementImages(input, current = []) {
  if (input === undefined) return undefined;
  if (!Array.isArray(input) || input.length > MAX_IMAGES) throw new AnnouncementImageError("Ajoutez au maximum 4 images.");
  const result = [], ids = new Set();
  let uploadedBytes = 0, storedBytes = 0;
  for (const item of input) {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new AnnouncementImageError("Image invalide.");
    if (typeof item.id === "string" && item.data === undefined) {
      const previous = current.find(image => image.id === item.id);
      if (!previous || ids.has(item.id)) throw new AnnouncementImageError("Une image jointe est introuvable ou dupliquée.");
      ids.add(item.id); result.push(previous); storedBytes += previous.size;
      continue;
    }
    if (typeof item.data !== "string" || item.data.length > Math.ceil(MAX_FILE_BYTES / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(item.data) || item.data.length % 4 !== 0)
      throw new AnnouncementImageError("Image invalide ou supérieure à 2 Mo.");
    const bytes = Buffer.from(item.data, "base64");
    uploadedBytes += bytes.length;
    if (!bytes.length || bytes.length > MAX_FILE_BYTES || uploadedBytes > MAX_TOTAL_BYTES)
      throw new AnnouncementImageError("Limite de 2 Mo par image et 3 Mo par annonce.");
    const isJpeg = bytes.length >= 3 && bytes[0]===0xff && bytes[1]===0xd8 && bytes[2]===0xff;
    const isPng = bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    const isWebp = bytes.length >= 12 && bytes.subarray(0,4).toString()==="RIFF" && bytes.subarray(8,12).toString()==="WEBP";
    if(!isJpeg && !isPng && !isWebp) throw new AnnouncementImageError("Format non autorisé : JPG, PNG ou WebP uniquement.");
    try {
      const image = sharp(bytes, { limitInputPixels: 25_000_000, failOn: "error" });
      const metadata = await image.metadata();
      if (!["jpeg", "png", "webp"].includes(metadata.format) || (metadata.pages ?? 1) > 1)
        throw new Error("Format");
      const data = await image.rotate().resize({width:1600,height:1600,fit:"inside",withoutEnlargement:true})
        .webp({quality:85}).toBuffer({resolveWithObject:true});
      if (data.data.length > MAX_FILE_BYTES) throw new AnnouncementImageError("L’image optimisée dépasse 2 Mo.");
      const id = randomUUID();
      const name = typeof item.name === "string" ? item.name.replace(/[\x00-\x1f\x7f]/g,"").trim().slice(0,120) : "";
      result.push({ id, name:name || "Image jointe", mime:"image/webp", data:new Binary(data.data),
        width:data.info.width, height:data.info.height, size:data.data.length });
      storedBytes += data.data.length;
    } catch (error) {
      if (error instanceof AnnouncementImageError) throw error;
      throw new AnnouncementImageError("Image illisible : utilisez un fichier JPG, PNG ou WebP non animé (25 mégapixels maximum).");
    }
  }
  if (storedBytes > MAX_TOTAL_BYTES) throw new AnnouncementImageError("Les images dépassent 3 Mo au total.");
  return result;
}
