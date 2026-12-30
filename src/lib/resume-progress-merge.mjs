/** La suppression serveur gagne sur les anciennes entrées, mais jamais sur
 * une reprise plus récente. Les mises à jour locales non synchronisées sont
 * conservées et renvoyées au serveur par le store du compte. */
export function mergeResumeProgress(local, remote, clearedAt = {}) {
  const merged = Object.fromEntries(Object.entries(remote).filter(([id, entry]) => (clearedAt[id] ?? 0) < entry.updatedAt));
  const pending = [];
  for (const [id, entry] of Object.entries(local)) {
    if ((clearedAt[id] ?? 0) >= entry.updatedAt) continue;
    if (!merged[id] || entry.updatedAt > merged[id].updatedAt) {
      merged[id] = entry;
      pending.push([id, entry]);
    }
  }
  return { merged, pending };
}
