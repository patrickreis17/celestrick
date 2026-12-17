/* Celestrick 3.5 — online, sem cache de navegação. Push não intercepta requisições. */
'use strict';
const VERSION='3.5.0';
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(k=>/^celestrick-v\d+$/.test(k)).map(k=>caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener('message',event=>{
  if(event.data?.type==='GET_VERSION'&&event.ports?.[0])event.ports[0].postMessage({version:VERSION});
  if(event.data?.type==='SKIP_WAITING')event.waitUntil(self.skipWaiting());
});
self.addEventListener('push',event=>{
  event.waitUntil(self.registration.showNotification('Pagamento pendente',{
    body:'Há repasse de energia aguardando pagamento. Abra o Celestrick para conferir.',
    icon:new URL('icon-192.webp',self.registration.scope).href,
    badge:new URL('icon-192.webp',self.registration.scope).href,
    tag:'celestrick-pagamento-pendente'
  }));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const target=new URL('?lembrete=pendente',self.registration.scope).href;
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    // Focus existing tab without destroying a calculation in progress.
    const existing=windows.find(w=>w.url.startsWith(self.registration.scope));
    if(existing){await existing.focus();existing.postMessage({type:'OPEN_PENDING'});}
    else await self.clients.openWindow(target);
  })());
});
