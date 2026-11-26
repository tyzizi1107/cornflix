const UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36";
const r=await fetch("https://miaw.tv/api/search?q=Gen",{headers:{"User-Agent":UA}});
const j=await r.json();
console.log(JSON.stringify(j.data.titles.slice(0,2),null,1));
