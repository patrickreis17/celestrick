/* Celestrick 3.4 — uma versão completa de arquivos estáticos por cache.
 * Sessões, histórico, fila offline, APIs e pagamentos nunca entram aqui.
 * Uma atualização só substitui o worker ativo após a escolha do usuário.
 */
'use strict';
const VERSION = '3.4.0';
const CACHE = 'celestrick-v340';
const VERSIONED = ['styles.css', 'config.js', 'core.js', 'auth.js', 'sync.js', 'app.js', 'tips.js', 'exports.js', 'avatars.js', 'vendor/supabase.js'];
const FILES = [
  './', 'index.html',
  ...VERSIONED.map(file => file + '?v=' + VERSION),
  'manifest.webmanifest', 'icon-180.webp', 'icon-192.webp', 'icon-512.webp',
  'assets/avatars/volt.webp', 'assets/avatars/lumi.webp',
  'assets/avatars/chuveirao.webp', 'assets/avatars/furacao.webp',
  'assets/avatars/frost.webp'
];
const BASE = new URL(self.registration.scope);
const INDEX = new URL('index.html', BASE).href;
const STATIC = new Map(FILES.map(file => {
  const url = new URL(file, BASE);
  return [url.pathname, url.href];
}));
const CACHE_PATTERN = /^celestrick-v(\d+)$/;
const cacheNumber = name => Number(CACHE_PATTERN.exec(name)?.[1] || 0);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const existed = (await caches.keys()).includes(CACHE);
    try {
      const cache = await caches.open(CACHE);
      // addAll grava o lote inteiro: qualquer arquivo ausente impede a instalação.
      // reload evita reutilizar o cache HTTP da edição anterior durante o download.
      await cache.addAll(FILES.map(file => new Request(new URL(file, BASE), { cache: 'reload' })));
    } catch (error) {
      if (!existed) await caches.delete(CACHE);
      throw error;
    }
    // Sem skipWaiting automático: o aplicativo oferece Atualizar / Agora não.
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'GET_VERSION' && event.ports?.[0]) {
    event.ports[0].postMessage({ version: VERSION });
  }
  if (event.data?.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const older = keys.filter(key => CACHE_PATTERN.test(key) && cacheNumber(key) < cacheNumber(CACHE));
    const previous = older.sort((a, b) => cacheNumber(b) - cacheNumber(a))[0];
    await Promise.all(older.filter(key => key !== previous).map(key => caches.delete(key)));
    // Mantém a edição imediatamente anterior para abas que ainda a utilizam.
    // Não apaga um cache mais novo que possa estar sendo instalado em outra aba.
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== BASE.origin || request.headers.has('Authorization')) return;
  if (!STATIC.has(url.pathname)) return;

  const isNavigation = request.mode === 'navigate' && (url.pathname === BASE.pathname || url.pathname === new URL(INDEX).pathname);
  const expected = STATIC.get(url.pathname);
  // Links de login/pagamento abrem o mesmo documento. Seus parâmetros não são
  // usados como chave nem gravados no cache; o JavaScript valida a sessão real.
  let cacheKey = isNavigation ? INDEX : expected;
  if (!isNavigation && url.search && url.href !== expected) cacheKey = null;

  event.respondWith((async () => {
    if (cacheKey) {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    } else {
      // Para uma aba antiga, procure só o endereço versionado exato. Nunca
      // substitua ?v=3.3.0 pelos arquivos ?v=3.4.0 silenciosamente.
      const keys = await caches.keys();
      const previous = keys.filter(key => CACHE_PATTERN.test(key) && cacheNumber(key) < cacheNumber(CACHE))
        .sort((a, b) => cacheNumber(b) - cacheNumber(a))[0];
      if (previous) {
        const cached = await (await caches.open(previous)).match(request);
        if (cached) return cached;
      }
    }
    try { return await fetch(request); }
    catch (_) { return Response.error(); }
    // Respostas da rede não modificam uma versão já instalada.
  })());
});
