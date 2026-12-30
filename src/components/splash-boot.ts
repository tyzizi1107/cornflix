/** Clés et script d'amorçage de l'écran d'arrivée (fichier serveur-compatible). */
export const LAST_ACTIVE_KEY = "animevision.last-active-at";
export const SESSION_KEY = "animevision.splash-seen";
export const RETURN_AFTER_MS = 4 * 60 * 60 * 1000;
export const SPLASH_MAX_MS = 4500;

/** Avant le premier affichage : première visite de la session, rechargement
 * explicite de l'accueil, ou longue absence. Jamais sur navigation SPA. */
export const SPLASH_BOOT_SCRIPT = `try{var n=Date.now(),l=Number(localStorage.getItem("${LAST_ACTIVE_KEY}"))||0,s=sessionStorage.getItem("${SESSION_KEY}"),r=performance.getEntriesByType("navigation")[0];if(!s||n-l>=${RETURN_AFTER_MS}||(location.pathname==="/"&&r&&r.type==="reload")){document.documentElement.setAttribute("data-splash","1");document.documentElement.setAttribute("data-splash-start",String(performance.now()))}}catch(e){document.documentElement.setAttribute("data-splash","1");document.documentElement.setAttribute("data-splash-start",String(performance.now()))}setTimeout(function(){document.documentElement.removeAttribute("data-splash");document.documentElement.removeAttribute("data-splash-start")},${SPLASH_MAX_MS});`;
