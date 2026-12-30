import { createHash, randomBytes } from "node:crypto";
import type { ObjectId, WithId } from "mongodb";
import { cookies, headers } from "next/headers";
import type { NextResponse } from "next/server";
import type { SafeUser, SessionDoc, UserDoc } from "./db-types";
import { COLLECTIONS, KINDS, getDb, scopedCollection } from "./mongodb";
import { normalizePreferences } from "./preferences";
import { normalizeAvatar } from "./avatar";
import { getClientIpFromHeaders } from "./api";
import { isIpBlocked } from "./ip-blocks";

export const SESSION_COOKIE = "av_session";
export const SESSION_DAYS = 60;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function toSafeUser(user: WithId<UserDoc>): SafeUser {
  return {
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    role: user.role === "admin" ? "admin" : "user",
    avatar: normalizeAvatar(user.avatar),
    preferences: normalizePreferences(user.preferences),
    createdAt: (user.createdAt ?? new Date()).toISOString(),
  };
}

export async function createSession(
  userId: ObjectId,
  options: { remember?: boolean; userAgent?: string; ip?: string } = {},
): Promise<{ token: string; expiresAt: Date; remember: boolean }> {
  const db = await getDb();
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  const remember = options.remember !== false;

  const session: SessionDoc = {
    tokenHash: hashToken(token),
    userId,
    createdAt: now,
    lastSeenAt: now,
    expiresAt,
    userAgent: options.userAgent?.slice(0, 280),
    ip: options.ip,
  };

  await scopedCollection<SessionDoc>(db, COLLECTIONS.comptes, KINDS.session).insertOne(session);
  return { token, expiresAt, remember };
}

export function attachSessionCookie(
  response: NextResponse,
  session: { token: string; expiresAt: Date; remember: boolean },
): void {
  response.cookies.set({
    name: SESSION_COOKIE,
    value: session.token,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    // « Se souvenir de moi » : cookie persistant qui survit à la fermeture du navigateur.
    ...(session.remember ? { expires: session.expiresAt } : {}),
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set({
    name: SESSION_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export async function getSessionToken(): Promise<string | null> {
  const store = await cookies();
  return store.get(SESSION_COOKIE)?.value ?? null;
}

export async function getSessionUser(): Promise<SafeUser | null> {
  const user = await getSessionUserDocument();
  return user ? toSafeUser(user) : null;
}

/** Le compte complet est déjà lu lors de la validation de la session. */
export async function getSessionUserDocument(): Promise<WithId<UserDoc> | null> {
  const token = await getSessionToken();
  if (!token) return null;
  const user = await getUserDocumentFromToken(token);
  if (!user) return null;
  const ip = getClientIpFromHeaders(await headers());
  if (await isIpBlocked(ip)) return null;
  return user;
}

export async function getUserFromToken(token: string): Promise<SafeUser | null> {
  const user = await getUserDocumentFromToken(token);
  return user ? toSafeUser(user) : null;
}

async function getUserDocumentFromToken(token: string): Promise<WithId<UserDoc> | null> {
  const db = await getDb();
  const tokenHash = hashToken(token);
  const now = new Date();

  const session = await scopedCollection<SessionDoc>(db, COLLECTIONS.comptes, KINDS.session)
    .findOne({ tokenHash, expiresAt: { $gt: now } });
  if (!session) return null;

  const user = await scopedCollection<UserDoc>(db, COLLECTIONS.comptes, KINDS.user).findOne({ _id: session.userId });
  if (!user || user.blockedAt) {
    await scopedCollection<SessionDoc>(db, COLLECTIONS.comptes, KINDS.session).deleteOne({ _id: session._id });
    return null;
  }

  // Rafraîchit « dernière activité » sans écrire à chaque requête.
  if (now.getTime() - session.lastSeenAt.getTime() > 15 * 60 * 1000) {
    void scopedCollection<SessionDoc>(db, COLLECTIONS.comptes, KINDS.session)
      .updateOne({ _id: session._id }, { $set: { lastSeenAt: now } })
      .catch(() => undefined);
  }

  return user;
}

export async function deleteSessionByToken(token: string): Promise<void> {
  const db = await getDb();
  await scopedCollection<SessionDoc>(db, COLLECTIONS.comptes, KINDS.session).deleteOne({ tokenHash: hashToken(token) });
}

export async function listSessions(userId: ObjectId) {
  const db = await getDb();
  return scopedCollection<SessionDoc>(db, COLLECTIONS.comptes, KINDS.session)
    .find({ userId, expiresAt: { $gt: new Date() } })
    .sort({ lastSeenAt: -1 })
    .toArray();
}

export async function deleteSessionById(userId: ObjectId, sessionId: string): Promise<boolean> {
  const db = await getDb();
  if (!/^[a-f0-9]{24}$/i.test(sessionId)) return false;
  const { ObjectId } = await import("mongodb");
  const result = await scopedCollection<SessionDoc>(db, COLLECTIONS.comptes, KINDS.session)
    .deleteOne({ _id: new ObjectId(sessionId), userId });
  return result.deletedCount === 1;
}

export async function deleteOtherSessions(userId: ObjectId, keepTokenHash: string): Promise<number> {
  const db = await getDb();
  const result = await scopedCollection<SessionDoc>(db, COLLECTIONS.comptes, KINDS.session)
    .deleteMany({ userId, tokenHash: { $ne: keepTokenHash } });
  return result.deletedCount;
}

export async function isAdmin(): Promise<boolean> {
  const user = await getSessionUser();
  return user?.role === "admin";
}
