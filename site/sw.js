'use strict';
// Never intercept API, sign-in callbacks, redirects or requests to other origins.
const cacheName='money-manager-offline-v1';
const shell=['/offline.html','/css/palette.css','/css/style.css','/icons/icon.svg','/js/offline.js'];
self.addEventListener('install',event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(cacheName);
  await Promise.all(shell.map(async path=>{
   const response=await fetch(path,{cache:'reload',credentials:'omit'});
   if(!response.ok||new URL(response.url).origin!==self.location.origin)throw Error('Offline files unavailable');
   // Pages redirects .html to an extensionless URL. Cache a direct navigation response.
   await cache.put(path,new Response(await response.blob(),{headers:response.headers}));
  }));
  await self.skipWaiting();
 })());
});
self.addEventListener('activate',event=>{
 event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('money-manager-offline-')&&k!==cacheName)
  .map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
 const req=event.request,url=new URL(req.url);
 if(req.method!=='GET'||url.origin!==self.location.origin||url.search||req.headers.has('Authorization'))return;
 const page=req.mode==='navigate'&&['/','/index.html','/offline','/offline.html'].includes(url.pathname);
 if(!page&&!shell.includes(url.pathname))return;
 event.respondWith(fetch(req).catch(async()=>{
  const cache=await caches.open(cacheName);
  return (await cache.match(page?'/offline.html':url.pathname))||Response.error();
 }));
});
