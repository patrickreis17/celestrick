/* Somente arquivos estáticos. Sessões, dados de usuários e pagamentos não são armazenados neste cache. */
const CACHE = 'celestrick-v330';
const FILES = ['./', 'index.html', 'styles.css', 'config.js', 'core.js', 'auth.js', 'app.js', 'tips.js', 'exports.js', 'avatars.js', 'vendor/supabase.js', 'manifest.webmanifest', 'icon-180.webp', 'icon-192.webp', 'icon-512.webp', 'assets/avatars/volt.webp', 'assets/avatars/lumi.webp', 'assets/avatars/chuveirao.webp', 'assets/avatars/furacao.webp', 'assets/avatars/frost.webp'];
const ALLOWED = new Set(FILES.map(file => new URL(file, self.registration.scope).pathname));
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)));
});
self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('celestrick-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || !ALLOWED.has(url.pathname)) return;
  const canonical = new URL(url.pathname, self.location.origin).href;
  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (response.ok && !url.search && !request.headers.has('Authorization')) {
        const cache = await caches.open(CACHE);
        await cache.put(canonical, response.clone());
      }
      return response;
    } catch {
      return await caches.match(canonical) || (request.mode === 'navigate' ? await caches.match(new URL('index.html', self.registration.scope).href) : null) || Response.error();
    }
  })());
});
