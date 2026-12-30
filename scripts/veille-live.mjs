/** Affichage du journal d'administration dans le terminal, sans relancer le scraper. */
const actions = {start:"DÉBUT",step:"ÉTAPE",add:"AJOUT",update:"MAJ",remove:"RETRAIT",info:"INFO",warning:"ATTENTION",error:"ERREUR",done:"FIN"};
const sources = {sync:"VEILLE",catalogue:"CATALOGUE",mangas:"MANGAS",calendar:"CALENDRIER"};
// Les titres proviennent d'une source externe : neutraliser les caractères de contrôle.
const clean = value => String(value??"").replace(/[\x00-\x1f\x7f-\x9f]/g," ").replace(/\s+/g," ").trim();
export function formatSyncEvent(event) {
  const date=new Date(event.at);
  const time=Number.isFinite(date.getTime())?date.toLocaleTimeString("fr-FR"):"--:--:--";
  const parts=[clean(event.title),clean(event.detail)].filter(Boolean);
  return `[${time}] [${sources[event.source]??clean(event.source)}] [${actions[event.action]??clean(event.action)}] ${parts.join(" — ")}`;
}

/** Un événement n'est imprimé qu'une fois, même si plusieurs réponses se recouvrent. */
export function createJournalPrinter(write=console.log) {
  let initialized=false, run=null, seen=new Set();
  return progress=>{
    const first=!initialized;
    initialized=true;
    if(!progress?.startedAt || !Array.isArray(progress.events))return;
    if(run!==progress.startedAt){run=progress.startedAt;seen=new Set();}
    for(const event of progress.events){
      if(!event?.id||seen.has(event.id))continue;
      seen.add(event.id);
      // Ne pas réafficher le journal d'une ancienne opération déjà terminée
      // au lancement de la commande. Un lot actif est affiché normalement.
      if(!(first&&!progress.running))write(formatSyncEvent(event));
    }
    // Le serveur ne conserve que les derniers événements d'un lot.
    if(seen.size>2000)seen=new Set(progress.events.map(event=>event.id));
  };
}

export function createLiveJournal({url,token,write=console.log,warn=console.warn,pollMs=800,fetchImpl=fetch}){
  const print=createJournalPrinter(write);
  let active=false,timer=null,pending=null,warned=false;
  const journalUrl=new URL(url);
  journalUrl.searchParams.set("journal","1");
  function refresh(){
    if(pending)return pending;
    pending=(async()=>{
      try{
        const response=await fetchImpl(journalUrl,{headers:{Authorization:`Bearer ${token}`},cache:"no-store",signal:AbortSignal.timeout(6000)});
        if(!response.ok)throw new Error(`HTTP ${response.status}`);
        const data=await response.json();
        print(data.progress);
        warned=false;
      }catch{
        if(!warned){warn("[journal] Lecture en direct momentanément indisponible. L’import continue.");warned=true;}
      }
    })().finally(()=>{pending=null;});
    return pending;
  }
  function schedule(){
    if(!active)return;
    timer=setTimeout(async()=>{await refresh();schedule();},pollMs);
    timer.unref?.();
  }
  return {
    async start(){
      if(active)return;
      active=true;
      await refresh();
      schedule();
    },
    async flush(){
      if(pending)await pending;
      await refresh();
    },
    async stop(){
      if(!active)return;
      active=false;
      if(timer)clearTimeout(timer);
      timer=null;
      if(pending)await pending;
      // Récupérer les derniers événements, y compris ceux de fin du lot.
      await refresh();
    },
  };
}
