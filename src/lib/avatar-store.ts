import { randomBytes } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { AVATAR_OPTIONS, DEFAULT_AVATAR, LEGACY_AVATAR_FILES, avatarImageSrc, isManagedAvatar, legacyAvatarReplacement } from "./avatar";
import type { UserDoc } from "./db-types";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "./mongodb";

export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
export const MAX_AVATAR_NAME_LENGTH = 40;

export type AvatarItem = {
  id: string;
  name: string;
  src: string;
  builtin: boolean;
  inUse: number;
};

type AvatarDoc = {
  _id: string;
  name: string;
  builtin?: boolean;
  order?: number;
  createdAt?: Date;
  updatedAt?: Date;
  packVersion?: number;
};

const PACK_VERSION = 2;
let catalogueMigration: Promise<void> | undefined;

function managedAvatarDir() {
  return path.join(process.cwd(), "data", "avatar-presets");
}

function defaultAvatarName(id: string) {
  return id === DEFAULT_AVATAR ? "Avatar par défaut" : `Avatar ${id.replace(/^avatar-/, "").replace(/\.[^.]+$/, "").replace(/^0/, "")}`;
}

async function avatarCollection() {
  return scopedCollection<AvatarDoc>(await getDb(), COLLECTIONS.accueil, KINDS.avatar);
}

async function migrateCatalogue() {
  const collection = await avatarCollection();
  const currentDefault = await collection.findOne({ _id: DEFAULT_AVATAR });
  if ((currentDefault?.packVersion ?? 0) >= PACK_VERSION) return;
  const now = new Date();
  const previous = await collection.find({ _id: { $in: LEGACY_AVATAR_FILES } }).toArray();
  const previousNames = new Map(previous.map((doc) => [legacyAvatarReplacement(doc._id), doc.name]));

  // Installer le nouveau pack une seule fois sans écraser les avatars personnalisés.
  await collection.bulkWrite(AVATAR_OPTIONS.map((id, index) => ({
    updateOne: {
      filter: { _id: id },
      update: { $setOnInsert: { name: previousNames.get(id) ?? defaultAvatarName(id), builtin: true, order: index, createdAt: now } },
      upsert: true,
    },
  })));

  // Les anciens comptes gardent leur numéro d'avatar, avec le nouveau visuel.
  const users = scopedCollection<UserDoc>(await getDb(), COLLECTIONS.comptes, KINDS.user);
  await users.bulkWrite(LEGACY_AVATAR_FILES.map((id) => ({
    updateMany: {
      filter: { avatar: id },
      update: { $set: { avatar: legacyAvatarReplacement(id)! } },
    },
  })));
  await collection.deleteMany({ _id: { $in: LEGACY_AVATAR_FILES }, builtin: true });
  // Ne pas réintroduire les avatars retirés volontairement depuis l'administration.
  await collection.updateOne({ _id: DEFAULT_AVATAR }, { $set: { packVersion: PACK_VERSION } });
}

async function ensureCatalogue() {
  if (!catalogueMigration) {
    catalogueMigration = migrateCatalogue().catch((error) => {
      catalogueMigration = undefined;
      throw error;
    });
  }
  await catalogueMigration;
}

export async function listAvatars(options: { withUsage?: boolean } = {}): Promise<AvatarItem[]> {
  await ensureCatalogue();
  const collection = await avatarCollection();
  const docs = await collection.find({}).sort({ order: 1, createdAt: 1, _id: 1 }).toArray();

  const usage = new Map<string, number>();
  if (options.withUsage && docs.length > 0) {
    const db = await getDb();
    const users = scopedCollection<UserDoc>(db, COLLECTIONS.comptes, KINDS.user);
    const counts = (await users
      .aggregate([
        { $match: { avatar: { $in: docs.map((doc) => doc._id) } } },
        { $group: { _id: "$avatar", count: { $sum: 1 } } },
      ])
      .toArray()) as Array<{ _id: string; count: number }>;
    for (const entry of counts) usage.set(entry._id, entry.count);
  }

  return docs.map((doc) => ({
    id: doc._id,
    name: doc.name,
    src: avatarImageSrc(doc._id),
    builtin: Boolean(doc.builtin),
    inUse: usage.get(doc._id) ?? 0,
  }));
}

export async function avatarExists(id: unknown): Promise<boolean> {
  if (typeof id !== "string" || id.length === 0) return false;
  await ensureCatalogue();
  const collection = await avatarCollection();
  const found = await collection.findOne({ _id: id }, { projection: { _id: 1 } });
  return Boolean(found);
}

export function cleanAvatarName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.replace(/\s+/g, " ").trim();
  if (!name || [...name].length > MAX_AVATAR_NAME_LENGTH) return null;
  return name;
}

export function detectImage(bytes: Uint8Array): { extension: string; mime: string } | null {
  if (
    bytes.length >= 6 &&
    (new TextDecoder().decode(bytes.slice(0, 6)) === "GIF87a" ||
      new TextDecoder().decode(bytes.slice(0, 6)) === "GIF89a")
  ) {
    return { extension: "gif", mime: "image/gif" };
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { extension: "png", mime: "image/png" };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { extension: "jpg", mime: "image/jpeg" };
  }
  if (
    bytes.length >= 12 &&
    new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF" &&
    new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP"
  ) {
    return { extension: "webp", mime: "image/webp" };
  }
  return null;
}

export async function addAvatar(input: {
  name: string;
  bytes: Uint8Array;
  extension: string;
}): Promise<AvatarItem> {
  await ensureCatalogue();
  const id = `av-${randomBytes(6).toString("hex")}.${input.extension}`;
  const directory = managedAvatarDir();
  await mkdir(directory, { recursive: true });
  const destination = path.join(directory, id);
  await writeFile(destination, input.bytes, { flag: "wx" });

  try {
    const collection = await avatarCollection();
    const last = await collection.find({}).sort({ order: -1 }).limit(1).toArray();
    const order = (last[0]?.order ?? 0) + 1;
    await collection.insertOne({
      _id: id,
      name: input.name,
      builtin: false,
      order,
      createdAt: new Date(),
    });
  } catch (error) {
    await rm(destination, { force: true }).catch(() => undefined);
    throw error;
  }

  return {
    id,
    name: input.name,
    src: avatarImageSrc(id),
    builtin: false,
    inUse: 0,
  };
}

export async function renameAvatar(id: string, name: string): Promise<boolean> {
  await ensureCatalogue();
  const collection = await avatarCollection();
  const result = await collection.updateOne(
    { _id: id },
    { $set: { name, updatedAt: new Date() } },
  );
  return result.matchedCount > 0;
}

export async function deleteAvatar(id: string): Promise<"ok" | "default" | "missing"> {
  await ensureCatalogue();
  if (id === DEFAULT_AVATAR) return "default";
  const collection = await avatarCollection();
  const doc = await collection.findOne({ _id: id });
  if (!doc) return "missing";

  await collection.deleteOne({ _id: id });
  if (isManagedAvatar(id)) {
    await rm(path.join(managedAvatarDir(), id), { force: true }).catch(() => undefined);
  }

  const db = await getDb();
  const users = scopedCollection<UserDoc>(db, COLLECTIONS.comptes, KINDS.user);
  await users.updateMany(
    { avatar: id },
    { $set: { avatar: DEFAULT_AVATAR, updatedAt: new Date() } },
  );
  return "ok";
}
