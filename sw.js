const CACHE_NAME = 'atoss-pwa-v2.0.1';
const SHARE_CACHE_NAME = 'atoss-share-temp';
const SHARED_PDF_KEY = './_shared_pdf';

const ASSETS = [
  './',
  './index.html',
  './styles/main.css',
  './src/app.js',
  './src/parser.js',
  './src/ics.js',
  './src/storage.js',
  './manifest.json',
  './icon.svg',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './lib/pdf.min.js',
  './lib/pdf.worker.min.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(ASSETS);
      // Only skip waiting on first-ever install when no active worker exists yet.
      if (!self.registration.active) {
        await self.skipWaiting();
      }
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME && key !== SHARE_CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function getRelativePath(requestUrl) {
  const url = new URL(requestUrl);
  const scopeUrl = new URL(self.registration.scope);
  if (url.origin !== scopeUrl.origin) return null;
  if (url.pathname.startsWith(scopeUrl.pathname)) {
    return url.pathname.slice(scopeUrl.pathname.length);
  }
  return url.pathname.replace(/^\//, '');
}

async function handleShareTargetPost(request) {
  try {
    const formData = await request.formData();
    const file = formData.get('pdf');
    if (file && typeof file.arrayBuffer === 'function') {
      const shareCache = await caches.open(SHARE_CACHE_NAME);
      const filename = typeof file.name === 'string' && file.name ? file.name : 'dienstplan.pdf';
      await shareCache.put(
        SHARED_PDF_KEY,
        new Response(file, {
          headers: {
            'Content-Type': 'application/pdf',
            'X-Filename': encodeURIComponent(filename),
          },
        })
      );
      return Response.redirect('./index.html?shared=1', 303);
    }
  } catch {
    // Fall through to clean redirect if formData parsing fails
  }
  return Response.redirect('./index.html', 303);
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }
  const response = await fetch(request);
  if (response && response.ok) {
    await cache.put(request, response.clone());
  }
  return response;
}

async function networkFirst(request, isNavigation) {
  const cache = await caches.open(CACHE_NAME);
  const url = new URL(request.url);
  try {
    const response = await fetch(request);
    if (response && response.ok && !url.search) {
      await cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) {
      return cached;
    }
    if (isNavigation || url.search) {
      const cleanMatch = await cache.match(`${url.origin}${url.pathname}`);
      if (cleanMatch) {
        return cleanMatch;
      }
      const shellFallback = await cache.match('./index.html');
      if (shellFallback) {
        return shellFallback;
      }
    }
    return new Response('Offline', {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

self.addEventListener('fetch', (event) => {
  const relPath = getRelativePath(event.request.url);
  if (relPath === null) return;

  if (
    event.request.method === 'POST' &&
    (relPath === '' || relPath === 'index.html')
  ) {
    event.respondWith(handleShareTargetPost(event.request));
    return;
  }

  if (event.request.method !== 'GET') return;

  if (
    relPath.startsWith('lib/') ||
    relPath.startsWith('icons/') ||
    relPath === 'icon.svg'
  ) {
    event.respondWith(cacheFirst(event.request));
    return;
  }

  const isNavigation = event.request.mode === 'navigate';
  event.respondWith(networkFirst(event.request, isNavigation));
});
