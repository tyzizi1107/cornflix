import { detectDockedTools, RETURN_STORAGE_KEY, safeReturnPath } from './detection.mjs';

function resume() {
  if (detectDockedTools()) {
    document.getElementById('status').textContent = 'Les outils semblent encore ouverts. Fermez-les avant de réessayer.';
    return;
  }
  let destination = '/';
  try {
    destination = safeReturnPath(sessionStorage.getItem(RETURN_STORAGE_KEY), location.origin);
    sessionStorage.removeItem(RETURN_STORAGE_KEY);
  } catch { /* Le retour à l'accueil reste possible. */ }
  location.replace(destination);
}

document.getElementById('return-to-site').addEventListener('click', resume);
// Le premier affichage reste bloqué même si un raccourci a été intercepté
// avant l'ouverture du panneau. Un rechargement volontaire reteste le signal.
if (performance.getEntriesByType('navigation')[0]?.type === 'reload') resume();
