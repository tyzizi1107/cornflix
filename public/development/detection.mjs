/** Raccourcis courants des outils de développement, sans désactiver les
 * raccourcis ordinaires (copier, rechercher, actualiser…). */
export function isDevToolsShortcut({ key, ctrlKey, shiftKey, altKey, metaKey }) {
  const pressed = String(key ?? '').toLowerCase();
  if (pressed === 'f12') return true;
  if (!['i', 'j', 'c', 'k'].includes(pressed)) return false;
  return Boolean((ctrlKey && shiftKey && !altKey && !metaKey) || (metaKey && altKey && !ctrlKey && !shiftKey));
}

/** Un grand écart sur un seul axe peut signaler un panneau ancré. Ce n'est
 * pas une API navigateur : éviter les signaux ambigus (zoom, petits écrans,
 * plein écran) et ne jamais utiliser de boucle debugger ou de test console. */
export function hasDockedToolsSignal({ outerWidth, outerHeight, innerWidth, innerHeight, desktop, fullscreen, scale = 1 }) {
  if (!desktop || fullscreen || Math.abs(scale - 1) > 0.02) return false;
  if (![outerWidth, outerHeight, innerWidth, innerHeight].every(n => Number.isFinite(n) && n > 0)) return false;
  const horizontal = outerWidth - innerWidth;
  const vertical = outerHeight - innerHeight;
  return (horizontal >= 200 && vertical >= 0 && vertical <= 175)
    || (vertical >= 245 && Math.abs(horizontal) <= 100);
}

export const WARNING_PATH = '/mode-developpement.html';
export const RETURN_STORAGE_KEY = 'cornflix:devtools:return-to';

/** Une destination enregistrée doit rester sur CornFlix, et ne jamais
 * renvoyer en boucle vers l'écran de blocage. */
export function safeReturnPath(value, origin) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return '/';
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || url.pathname === WARNING_PATH || url.pathname.startsWith('/development/')) return '/';
    return url.pathname + url.search + url.hash;
  } catch { return '/'; }
}

export function detectDockedTools(win = window, doc = document) {
  return hasDockedToolsSignal({
    outerWidth: win.outerWidth, outerHeight: win.outerHeight,
    innerWidth: win.innerWidth, innerHeight: win.innerHeight,
    desktop: win.matchMedia('(hover: hover) and (pointer: fine)').matches,
    fullscreen: Boolean(doc.fullscreenElement),
    scale: win.visualViewport?.scale ?? 1,
  });
}
