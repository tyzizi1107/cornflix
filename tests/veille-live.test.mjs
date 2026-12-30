import test from "node:test";
import assert from "node:assert/strict";
import { createJournalPrinter,createLiveJournal,formatSyncEvent } from "../scripts/veille-live.mjs";

const event=(id,title,action="info")=>({id,at:"2026-12-29T12:00:00Z",source:"catalogue",action,title});
test("Le journal ignore une ancienne opération et déduplique les événements en direct",()=>{
  const lines=[],print=createJournalPrinter(line=>lines.push(line));
  const a=event("1","Ancienne fiche"),b=event("2","Nouvelle fiche","add");
  print({startedAt:"old",running:false,events:[a]});
  assert.equal(lines.length,0);
  print({startedAt:"new",running:true,events:[b]});
  print({startedAt:"new",running:true,events:[b,event("3","Deuxième fiche","update")]});
  assert.equal(lines.length,2);
  assert.match(lines[0],/\[AJOUT\] Nouvelle fiche/);
  assert.match(lines[1],/\[MAJ\] Deuxième fiche/);
  print({startedAt:"next",running:true,events:[b]});
  assert.equal(lines.length,3);
});
test("Le texte externe ne contient pas de caractères de contrôle dans le terminal",()=>{
  const text=formatSyncEvent(event("1","Titre\x1b[2J\nSuite"));
  assert.doesNotMatch(text,/[\x00-\x1f]/);
});
test("Le suivi authentifié récupère une fiche avant la fin d'un lot",async()=>{
  const lines=[],requests=[];
  let running=false;
  const journal=createLiveJournal({
    url:"http://localhost:3000/api/administration/veille",token:"test-token",pollMs:5,
    write:line=>lines.push(line),warn:()=>assert.fail("Le journal doit être disponible"),
    fetchImpl:async(url,options)=>{
      requests.push([String(url),options.headers.Authorization]);
      return {ok:true,json:async()=>({progress:running?{startedAt:"current",running:true,events:[event("1","Fiche en cours")]}:null})};
    }
  });
  await journal.start();
  running=true;
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(lines.length,1);
  await journal.stop();
  assert.equal(lines.length,1);
  assert.ok(requests.every(([url,auth])=>url.endsWith("?journal=1")&&auth==="Bearer test-token"));
});
