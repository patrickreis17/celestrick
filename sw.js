
/* Celestrick 3.4.3 - Recuperacao de estabilidade */
'use strict';

const VERSION = '3.4.3';

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();

    await Promise.all(
      keys
        .filter(key => /^celestrick-v\d+$/.test(key))
        .map(key => caches.delete(key))
    );

    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (
    event.data?.type === 'GET_VERSION' &&
    event.ports?.[0]
  ) {
    event.ports[0].postMessage({
      version: VERSION
    });
  }

  if (event.data?.type === 'SKIP_WAITING') {
    event.waitUntil(self.skipWaiting());
  }
});

/*
 * Recuperacao temporaria:
 * o navegador utiliza diretamente a rede.
 * Nenhuma requisicao e interceptada pelo worker.
 *
 * LocalStorage, IndexedDB, Supabase,
 * sessoes e historicos permanecem intactos.
 */
