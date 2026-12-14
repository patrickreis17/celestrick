/* Celestrick 3.4.2
 * Atualizacao de estabilidade.
 * Prioridade para arquivos atualizados.
 * Suporte offline preservado.
 */

'use strict';

const VERSION = '3.4.2';
const ASSET_VERSION = '3.4.0';
const CACHE = 'celestrick-v342';

const BASE = new URL(self.registration.scope);
const INDEX = new URL('index.html', BASE).href;

const VERSIONED = [
  'styles.css',
  'config.js',
  'core.js',
  'auth.js',
  'sync.js',
  'app.js',
  'tips.js',
  'exports.js',
  'avatars.js',
  'vendor/supabase.js'
];

const FILES = [
  './',
  ...VERSIONED.map(
    file => file + '?v=' + ASSET_VERSION
  ),
  'manifest.webmanifest',
  'icon-180.webp',
  'icon-192.webp',
  'icon-512.webp',
  'assets/avatars/volt.webp',
  'assets/avatars/lumi.webp',
  'assets/avatars/chuveirao.webp',
  'assets/avatars/furacao.webp',
  'assets/avatars/frost.webp'
];

const STATIC = new Map(
  FILES.map(file => {
    const url = new URL(file, BASE);
    return [url.pathname, url.href];
  })
);

const CACHE_PATTERN = /^celestrick-v(\d+)$/;

const cacheNumber = name =>
  Number(CACHE_PATTERN.exec(name)?.[1] || 0);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE);

      await cache.addAll(
        FILES.map(file =>
          new Request(new URL(file, BASE), {
            cache: 'reload'
          })
        )
      );

      await self.skipWaiting();

    } catch (error) {
      await caches.delete(CACHE);
      throw error;
    }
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

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();

    const older = keys
      .filter(key =>
        CACHE_PATTERN.test(key) &&
        cacheNumber(key) < cacheNumber(CACHE)
      )
      .sort((a, b) =>
        cacheNumber(b) - cacheNumber(a)
      );

    const previous = older[0];

    await Promise.all(
      older
        .filter(key => key !== previous)
        .map(key => caches.delete(key))
    );

    await self.clients.claim();
  })());
});

function offlineResponse() {
  return new Response(
    'Celestrick temporariamente indisponivel. ' +
    'Verifique sua conexao e tente novamente.',
    {
      status: 503,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8'
      }
    }
  );
}

async function findCached(request) {
  const keys = await caches.keys();

  const available = keys
    .filter(key =>
      CACHE_PATTERN.test(key) &&
      cacheNumber(key) <= cacheNumber(CACHE)
    )
    .sort((a, b) =>
      cacheNumber(b) - cacheNumber(a)
    );

  for (const name of available) {
    const cache = await caches.open(name);
    const response = await cache.match(request);

    if (response) {
      return response;
    }
  }

  return null;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);

  if (
    request.method !== 'GET' ||
    url.origin !== BASE.origin ||
    request.headers.has('Authorization')
  ) {
    return;
  }

  const isNavigation =
    request.mode === 'navigate' &&
    (
      url.pathname === BASE.pathname ||
      url.pathname === new URL(INDEX).pathname
    );

  // Navegacao sempre atualizada quando online.
  if (isNavigation) {
    event.respondWith((async () => {
      try {
        const response = await fetch(request, {
          cache: 'no-store'
        });

        if (response.status < 500) {
          return response;
        }

      } catch (_) {
        // Sem conexao.
      }

      try {
        const cached = await findCached(BASE.href);

        if (cached) {
          return new Response(
            await cached.arrayBuffer(),
            {
              status: 200,
              headers: {
                'Content-Type':
                  'text/html; charset=utf-8'
              }
            }
          );
        }

      } catch (_) {
        // Cache indisponivel.
      }

      return offlineResponse();
    })());

    return;
  }

  // Nao intercepta APIs ou arquivos desconhecidos.
  if (!STATIC.has(url.pathname)) {
    return;
  }

  const expected = STATIC.get(url.pathname);

  const cacheKey =
    url.search && url.href !== expected
      ? request
      : expected;

  // Prioriza arquivos atualizados da rede.
  event.respondWith((async () => {
    try {
      const response = await fetch(request, {
        cache: 'no-store'
      });

      if (response.ok) {
        try {
          const cache = await caches.open(CACHE);

          await cache.put(
            cacheKey,
            response.clone()
          );

        } catch (_) {
          // Falha no cache nao impede o uso.
        }

        return response;
      }

      if (response.status < 500) {
        return response;
      }

    } catch (_) {
      // Sem rede: utiliza o cache offline.
    }

    try {
      const cached = await findCached(cacheKey);

      if (cached) {
        return cached;
      }

    } catch (_) {
      // Cache indisponivel.
    }

    return offlineResponse();
  })());
});
