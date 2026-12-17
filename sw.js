// Lockinn: virker uten nett. Siden hentes fra nettet når det går, ellers fra lageret.
const C='lockin-v22';
const FILES=['./','vendor/supabase.js','index.html','fonts.css','fonts/geist-latin.woff2','fonts/bricolage-grotesque-latin-wght-normal.woff2','fonts/gochi-hand-latin-400-normal.woff2','fonts/geist-latin-ext.woff2','fonts/geist-mono-latin.woff2','fonts/geist-mono-latin-ext.woff2','icon.svg','icon-192.png','manifest.webmanifest'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const r=e.request,u=new URL(r.url);if(r.method!=='GET'||u.origin!==location.origin)return;
 if(r.mode==='navigate'){const key=u.pathname==='/'||u.pathname==='/index.html'?'./':u.pathname;
  e.respondWith(fetch(r).then(res=>{if(res.ok){const cp=res.clone();caches.open(C).then(c=>c.put(key,cp))}return res}).catch(()=>caches.match(key).then(m=>m||caches.match('./'))));return}
 e.respondWith(caches.match(r).then(m=>m||fetch(r).then(res=>{if(res.ok){const cp=res.clone();caches.open(C).then(c=>c.put(r,cp))}return res})))});
