/**
 * Mesure du parcours réel dans Chrome (pas le temps de téléchargement HTML).
 * Lancer le build de production, puis Chrome avec un profil de test séparé :
 *   google-chrome --headless=new --remote-debugging-port=9331 --user-data-dir=/tmp/cornflix-benchmark
 *   node scripts/benchmark-watch.mjs http://localhost:3107/film/497 2000
 * Choisir une fiche dont la lecture est autorisée. Aucune URL de flux ni image
 * vidéo n'est enregistrée. Le délai de consultation avant clic est en ms.
 */
const url = process.argv[2] ?? "http://localhost:3107/film/497";
const dwell = Math.max(0, Number(process.argv[3] ?? 2_000));
const debuggerOrigin = process.env.CHROME_DEBUG_URL ?? "http://127.0.0.1:9331";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const target = await (await fetch(debuggerOrigin + "/json/new?about:blank", { method: "PUT" })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});
let id = 0;
const pending = new Map();
ws.addEventListener("message", event => {
  const message = JSON.parse(event.data);
  if (!pending.has(message.id)) return;
  const { resolve, reject } = pending.get(message.id);
  pending.delete(message.id);
  message.error ? reject(new Error(message.error.message)) : resolve(message.result);
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const requestId = ++id;
  pending.set(requestId, { resolve, reject });
  ws.send(JSON.stringify({ id: requestId, method, params }));
});
const evaluate = async expression => {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
};
const button = `(() => {
  const link = [...document.querySelectorAll('a[href^="/watch/"], a[href^="/regarder/"]')]
    .find(a => /Regarder|Reprendre/.test(a.textContent));
  if (!link) return null;
  link.scrollIntoView({block:"center", behavior:"instant"});
  const rect = link.getBoundingClientRect();
  return {x:rect.x + rect.width/2, y:rect.y + rect.height/2, href:link.getAttribute("href")};
})()`;
try {
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Network.enable");
  await send("Network.clearBrowserCache");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.perfWatch = { click:null, route:null, firstProvider:null, playing:null, loadedData:null, requests:0 };
    const originalFetch = window.fetch;
    window.fetch = async function(...args) {
      const isStream = String(args[0]?.url || args[0]).includes("/api/streams?");
      if (isStream) window.perfWatch.requests++;
      const response = await originalFetch.apply(this,args);
      if (isStream && response.ok && response.body) {
        const clone = response.clone();
        (async () => {
          try {
            const reader = clone.body.pipeThrough(new TextDecoderStream()).getReader();
            let buffer = "";
            while (true) {
              const {done, value} = await reader.read();
              buffer += value || "";
              const lines = buffer.split("\\n");
              buffer = done ? "" : lines.pop();
              for (const line of lines) {
                if (!line.trim()) continue;
                const data = JSON.parse(line);
                if (data.streams?.length && window.perfWatch.firstProvider === null)
                  window.perfWatch.firstProvider = performance.now();
              }
              if (done) break;
            }
          } catch {}
        })();
      }
      return response;
    };
    document.addEventListener("click", event => {
      if (event.target.closest('a[href^="/watch/"], a[href^="/regarder/"]')) window.perfWatch.click = performance.now();
    }, true);
    document.addEventListener("loadeddata", event => {
      if (event.target.tagName === "VIDEO" && event.target.isConnected && window.perfWatch.loadedData === null)
        window.perfWatch.loadedData = performance.now();
    }, true);
    document.addEventListener("playing", event => {
      if (event.target.tagName === "VIDEO" && event.target.isConnected && window.perfWatch.playing === null)
        window.perfWatch.playing = performance.now();
    }, true);
    setInterval(() => {
      if (/^\\/(watch|regarder)\\//.test(location.pathname) && document.querySelector("video") && window.perfWatch.route === null)
        window.perfWatch.route = performance.now();
    }, 50);
  ` });
  await send("Page.navigate", { url });
  let rect = null;
  for (let i = 0; i < 100; i++) {
    rect = await evaluate(button).catch(() => null);
    if (rect) break;
    await sleep(350);
  }
  if (!rect) throw new Error("Bouton de lecture introuvable.");
  await sleep(dwell);
  rect = await evaluate(button);
  if (!rect) throw new Error("Bouton disparu.");
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x, y: rect.y });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
  let metrics;
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    metrics = await evaluate("window.perfWatch");
    if (!metrics || metrics.click === null) throw new Error("Le clic n'a pas atteint le bouton ou a rechargé le document.");
    if (metrics.playing !== null) break;
    if (i % 5 === 0) console.log("En attente de lecture :", i + 1, "s");
  }
  const elapsed = value => value == null || metrics?.click == null ? null : Math.round(value - metrics.click);
  console.log(JSON.stringify({
    consultationAvantClicMs: dwell,
    lecteurAfficheMs: elapsed(metrics?.route),
    premierFluxMs: elapsed(metrics?.firstProvider),
    sourceChoisieMs: elapsed(await evaluate('performance.getEntriesByName("cornflix:first-playable-source")[0]?.startTime ?? null')),
    premiereImageDecodeeMs: elapsed(metrics?.loadedData),
    debutLectureMs: elapsed(metrics?.playing),
    requetesSources: metrics?.requests,
  }, null, 2));
} finally {
  ws.close();
  await fetch(debuggerOrigin + "/json/close/" + target.id).catch(() => undefined);
}
