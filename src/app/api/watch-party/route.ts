import { createHash, randomBytes } from "node:crypto";
import { isSameOrigin, jsonError, readJson } from "@/lib/api";
import { getSessionUser } from "@/lib/auth";
import { COLLECTIONS, getDb } from "@/lib/mongodb";
import {
  PARTY_CAPACITY, PARTY_CODE, PARTY_ID, partyMediaPath, partyWatchHref,
  type PartyItem, type PartyMember, type PartyMessage, type PartyPlayback, type PartySnapshot,
} from "@/lib/watch-party";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type StoredMember = Omit<PartyMember, "online"> & {
  secret: string;
  seen: number;
  banned?: boolean;
  left?: boolean;
  lastMessage?: number;
};

type PartyDocument = PartyPlayback & PartyItem & {
  _id: string;
  updatedAt: number;
  expiresAt: Date;
  members: Record<string, StoredMember>;
  controller: string;
  locked: boolean;
  messages: PartyMessage[];
  queue: PartyItem[];
  revision: number;
};

const LIFETIME_MS = 12 * 60 * 60 * 1000;
const NO_STORE = { "Cache-Control": "no-store" };

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const rooms = async () => (await getDb()).collection<PartyDocument>(COLLECTIONS.watchParties);
const active = (id: string) => ({ _id: id, expiresAt: { $gt: new Date() } });
const idFrom = (request: Request) => new URL(request.url).searchParams.get("id") ?? "";
const canControl = (member: StoredMember) => member.role !== "guest";

function credential(request: Request) {
  return request.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{16})\.([a-f0-9]{64})$/);
}

function snapshot(room: PartyDocument, me: string): PartySnapshot {
  const { _id: id, media, title, language, position, playing, rate, updatedAt, controller, locked, messages, queue } = room;
  const serverTime = Date.now();
  const members = Object.values(room.members).filter((member) => !member.banned && !member.left)
    .map(({ id, name, role, muted, seen }) => ({ id, name, role, muted, online: serverTime - seen < 20000 }));
  return { id, media, title, language, position, playing, rate, updatedAt, serverTime, me, controller, locked, members, messages, queue };
}

function reply(room: PartyDocument, me: string, token?: string) {
  return Response.json({ room: snapshot(room, me), ...(token ? { token } : {}) }, { headers: NO_STORE });
}

function readPlayback(value: Record<string, unknown> | null): PartyPlayback | null {
  if (!value) return null;
  const { position, playing, rate } = value;
  if (typeof position !== "number" || !Number.isFinite(position) || position < 0 || position > 86400) return null;
  if (typeof playing !== "boolean" || typeof rate !== "number" || !Number.isFinite(rate) || rate < 0.5 || rate > 2) return null;
  return { position, playing, rate };
}

function readItem(body: Record<string, unknown> | null): PartyItem | null {
  const { media, title, language } = body ?? {};
  if (typeof media !== "string" || !partyMediaPath(media) || typeof title !== "string" || !title.trim() || title.length > 200) return null;
  return { media, title: title.trim(), ...(language === "vf" || language === "vostfr" || language === "vo" ? { language } : {}) };
}

function makeMember(name: string, role: StoredMember["role"]) {
  const id = randomBytes(8).toString("hex");
  const secret = randomBytes(32).toString("hex");
  const stored: StoredMember = { id, name, role, muted: false, seen: Date.now(), secret: hash(secret) };
  return { stored, token: `${id}.${secret}` };
}

function signedMember(request: Request, room: PartyDocument) {
  const match = credential(request);
  if (!match) return null;
  const member = room.members?.[match[1]];
  return member?.secret === hash(match[2]) && !member.banned && !member.left ? member : null;
}

function membership(member: StoredMember) {
  return {
    [`members.${member.id}.secret`]: member.secret,
    [`members.${member.id}.banned`]: { $ne: true },
    [`members.${member.id}.left`]: { $ne: true },
  };
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const code = params.get("code")?.trim().toLowerCase();
  if (code) {
    if (!PARTY_CODE.test(code) && !PARTY_ID.test(code)) return jsonError(400, "Code de salon invalide.");
    const db = await rooms();
    const found = await db.findOne({ _id: { $regex: `^${code}` }, expiresAt: { $gt: new Date() }, members: { $exists: true } });
    const href = found && partyWatchHref(found, found._id);
    return href ? Response.json({ href }, { headers: NO_STORE }) : jsonError(404, "Salon introuvable.");
  }
  const id = idFrom(request);
  if (!PARTY_ID.test(id)) return jsonError(400, "Invitation invalide.");
  const db = await rooms();
  const room = await db.findOne(active(id));
  if (!room?.members) return jsonError(404, "Ce salon est fermé ou a expiré.");
  const member = signedMember(request, room);
  if (!member) return jsonError(403, "Vous n’avez plus accès à ce salon.");
  if (Date.now() - member.seen > 5000) {
    await db.updateOne({ ...active(id), ...membership(member) }, { $set: { [`members.${member.id}.seen`]: Date.now() } });
    member.seen = Date.now();
  }
  return reply(room, member.id);
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError(403, "Origine invalide.");
  const body = await readJson<Record<string, unknown>>(request);
  const id = idFrom(request);
  const db = await rooms();
  if (!id) {
    const user = await getSessionUser();
    if (!user) return jsonError(401, "Connectez-vous pour créer une party.");
    const playback = readPlayback(body);
    const item = readItem(body);
    if (!item || !playback) return jsonError(400, "Informations de lecture invalides.");
    const { stored, token } = makeMember(user.name, "host");
    const now = Date.now();
    const room: PartyDocument = {
      _id: randomBytes(16).toString("hex"),
      ...item, ...playback, updatedAt: now, expiresAt: new Date(now + LIFETIME_MS),
      members: { [stored.id]: stored }, controller: stored.id, locked: false, messages: [], queue: [], revision: 0,
    };
    await db.insertOne(room);
    return reply(room, stored.id, token);
  }

  if (!PARTY_ID.test(id)) return jsonError(400, "Invitation invalide.");
  const room = await db.findOne(active(id));
  if (!room?.members) return jsonError(404, "Ce salon est fermé ou a expiré.");
  const member = signedMember(request, room);
  const action = body?.action;
  if (action === "join") {
    if (member) return reply(room, member.id);
    if (credential(request)) return jsonError(403, "Vous n’avez plus accès à ce salon.");
    if (room.locked) return jsonError(403, "Ce salon est verrouillé.");
    const remaining = Object.values(room.members).filter((m) => !m.left && !m.banned);
    if (remaining.length >= PARTY_CAPACITY || Object.keys(room.members).length >= 100) return jsonError(409, "Ce salon est complet.");
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 32) : "";
    const { stored, token } = makeMember(name || `Invité ${remaining.length}`, "guest");
    const next = await db.findOneAndUpdate(
      { ...active(id), revision: room.revision, locked: false },
      { $set: { [`members.${stored.id}`]: stored }, $inc: { revision: 1 } },
      { returnDocument: "after" },
    );
    return next ? reply(next, stored.id, token) : jsonError(409, "Le salon a changé. Réessayez.");
  }

  if (!member) return jsonError(403, "Vous n’avez plus accès à ce salon.");
  const base = { ...active(id), ...membership(member) };
  if (action === "chat") {
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text || text.length > 300) return jsonError(400, "Votre message doit contenir de 1 à 300 caractères.");
    const now = Date.now();
    const prefix = `members.${member.id}`;
    const next = await db.findOneAndUpdate({
      ...base,
      [`${prefix}.muted`]: false,
      $or: [{ [`${prefix}.lastMessage`]: { $exists: false } }, { [`${prefix}.lastMessage`]: { $lt: now - 900 } }],
    }, {
      $push: { messages: { $each: [{ id: randomBytes(8).toString("hex"), name: member.name, text, at: now }], $slice: -60 } },
      $set: { [`${prefix}.lastMessage`]: now },
    }, { returnDocument: "after" });
    return next ? reply(next, member.id) : jsonError(429, "Chat indisponible ou message envoyé trop vite.");
  }

  const changes: Record<string, unknown> = {};
  if (action === "leave" && member.role !== "host") {
    changes[`members.${member.id}.left`] = true;
    if (room.controller === member.id) {
      changes.controller = Object.values(room.members).find((m) => m.role === "host")?.id;
      changes.playing = false;
    }
  } else if (action === "claim" && canControl(member)) {
    changes.controller = member.id;
    changes.playing = false;
    changes.updatedAt = Date.now();
  } else if (action === "queue" && canControl(member)) {
    const item = readItem(body);
    if (!item || room.queue.length >= 12) return jsonError(400, "Programme invalide ou complet.");
    changes.queue = [...room.queue, item];
  } else if (action === "switch" && room.controller === member.id) {
    const next = readItem(body);
    if (!next || next.media === room.media) return jsonError(400, "Épisode invalide ou déjà en cours.");
    if (body.from !== room.media) return jsonError(409, "Le salon a déjà changé d’épisode.");
    const queue = room.queue[0]?.media === next.media ? room.queue.slice(1) : room.queue;
    Object.assign(changes, next, { language: next.language ?? null, queue, position: 0, rate: 1, playing: false, updatedAt: Date.now() });
  } else if (action === "advance" && room.controller === member.id) {
    const [next, ...queue] = room.queue;
    if (!next) return jsonError(400, "Le programme est vide.");
    Object.assign(changes, next, { language: next.language ?? null, queue, position: 0, rate: 1, playing: false, updatedAt: Date.now() });
  } else if (action === "lock" && member.role === "host") {
    changes.locked = body.locked === true;
  } else if ((action === "kick" || action === "mute" || action === "promote") && member.role === "host") {
    const target = typeof body.member === "string" && /^[a-f0-9]{16}$/.test(body.member) ? room.members[body.member] : null;
    if (!target || target.role === "host" || target.banned || target.left) return jsonError(400, "Participant introuvable.");
    if (action === "kick") changes[`members.${target.id}.banned`] = true;
    if (action === "mute") changes[`members.${target.id}.muted`] = !target.muted;
    if (action === "promote") changes[`members.${target.id}.role`] = target.role === "guest" ? "cohost" : "guest";
    if (room.controller === target.id && action !== "mute") {
      changes.controller = member.id;
      changes.playing = false;
      changes.updatedAt = Date.now();
    }
  } else {
    return jsonError(403, "Action réservée à l’hôte ou au co-hôte.");
  }
  const next = await db.findOneAndUpdate(
    { ...base, revision: room.revision },
    { $set: changes, $inc: { revision: 1 } },
    { returnDocument: "after" },
  );
  return next ? reply(next, member.id) : jsonError(409, "Le salon a changé. Réessayez.");
}

export async function PATCH(request: Request) {
  if (!isSameOrigin(request)) return jsonError(403, "Origine invalide.");
  const id = idFrom(request);
  const token = credential(request);
  if (!PARTY_ID.test(id) || !token) return jsonError(403, "Commande réservée au responsable de la lecture.");
  const body = await readJson<Record<string, unknown>>(request);
  const playback = readPlayback(body);
  if (!playback || typeof body.media !== "string") return jsonError(400, "Informations de lecture invalides.");
  const room = await (await rooms()).findOneAndUpdate(
    {
      ...active(id), controller: token[1], media: body.media,
      [`members.${token[1]}.secret`]: hash(token[2]), [`members.${token[1]}.banned`]: { $ne: true },
    },
    { $set: { ...playback, updatedAt: Date.now() } },
    { returnDocument: "after" },
  );
  return room ? reply(room, token[1]) : jsonError(409, "Les commandes ont été transférées.");
}

export async function DELETE(request: Request) {
  if (!isSameOrigin(request)) return jsonError(403, "Origine invalide.");
  const id = idFrom(request);
  const token = credential(request);
  if (!PARTY_ID.test(id) || !token) return jsonError(403, "Commande réservée à l’hôte.");
  const result = await (await rooms()).deleteOne({
    ...active(id), [`members.${token[1]}.secret`]: hash(token[2]), [`members.${token[1]}.role`]: "host",
  });
  return result.deletedCount ? new Response(null, { status: 204 }) : jsonError(404, "Ce salon est fermé ou a expiré.");
}
