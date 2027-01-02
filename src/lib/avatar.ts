export const DEFAULT_AVATAR = "default.jpg";
export const AVATAR_FILES = Array.from({ length: 50 }, (_, index) => `avatar-${String(index + 1).padStart(2, "0")}.png`);
export const AVATAR_OPTIONS = [DEFAULT_AVATAR, ...AVATAR_FILES] as const;
export const LEGACY_AVATAR_FILES = Array.from({ length: 20 }, (_, index) => `${index + 1}.jpg`);

export function legacyAvatarReplacement(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const index = LEGACY_AVATAR_FILES.indexOf(value);
  return index < 0 ? undefined : AVATAR_FILES[index];
}

const CUSTOM_AVATAR_PATH = /^\/(?:api\/(?:account|compte)\/avatar|images\/avatar\/custom)\/[a-f0-9]{24}\/[\w-]+\.(?:gif|png|jpe?g|webp)$/i;
const MANAGED_AVATAR_NAME = /^av-[a-f0-9]{12}\.(?:gif|png|jpe?g|webp)$/i;

export function isCustomAvatar(value: unknown): value is string {
  return typeof value === "string" && CUSTOM_AVATAR_PATH.test(value);
}

export function isManagedAvatar(value: unknown): value is string {
  return typeof value === "string" && MANAGED_AVATAR_NAME.test(value);
}

export function isAvatarImage(value: unknown): value is string {
  return (
    (typeof value === "string" && AVATAR_OPTIONS.includes(value as (typeof AVATAR_OPTIONS)[number])) ||
    isManagedAvatar(value)
  );
}

export function normalizeAvatar(value: unknown): string {
  return legacyAvatarReplacement(value) ?? (isAvatarImage(value) || isCustomAvatar(value) ? value : DEFAULT_AVATAR);
}

export function avatarImageSrc(value: unknown): string {
  const avatar = normalizeAvatar(value);
  if (isCustomAvatar(avatar)) return avatar.replace(/^\/images\/avatar\/custom\//, "/api/compte/avatar/");
  if (isManagedAvatar(avatar)) return `/api/avatar-preset/${encodeURIComponent(avatar)}`;
  return `/api/avatar-preset/${encodeURIComponent(avatar)}?v=2`;
}
