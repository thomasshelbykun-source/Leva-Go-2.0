// Service worker simples: guarda a "casca" da aplicação para abrir sem rede.
// Os pedidos à API nunca são guardados em cache (dados pessoais e estados em tempo real).
// v4: só guarda ficheiros JavaScript, CSS e imagens que chegaram bem (nunca uma página HTML no lugar de um ficheiro).
const CACHE = 'levago-shell-v5';
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([
    '/icon.svg', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png',
    '/icon-maskable-512.png', '/apple-touch-icon.png',
  ])));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
function cacheable(res) {
  const type = res.headers.get('content-type') || '';
  return res.ok && !type.includes('text/html');
}
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // O protótipo (/prototipo/) é uma página à parte: não substitui a casca da aplicação.
  if (url.pathname.startsWith('/prototipo')) return;
  if (e.request.mode === 'navigate') {
    // Rede primeiro. A última página que abriu bem fica guardada para quando não há rede.
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put('/index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('/index.html')),
    );
    return;
  }
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/img/')) {
    e.respondWith(
      caches.match(e.request).then(
        (hit) =>
          hit ||
          fetch(e.request).then((res) => {
            if (cacheable(res)) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(e.request, copy));
            }
            return res;
          }),
      ),
    );
  }
});

// Apenas mensagens de encomendas. Nunca abrir ligações externas através de um aviso.
function orderPath(path) {
  return typeof path === 'string' && /^\/(cliente\/encomendas|admin\/encomendas|estafeta\/tarefa)\/[A-Za-z0-9_-]{1,80}$/.test(path);
}
self.addEventListener('push', (e) => {
  if (!e.data) return;
  const {receipt} = e.data.json();
  if (!receipt) return;
  e.waitUntil((async () => {
    const res = await fetch('/v1/alerts/display', {method:'POST',cache:'no-store',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({receipt})});
    if (res.status !== 200) return;
    const item = await res.json();
    if (!orderPath(item.path) || !item.id) return;
    await self.registration.showNotification(item.title, {
      body: item.body, tag: item.id, icon: '/icon.svg', data: { path: item.path },
    });
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const path = e.notification.data?.path;
  if (!orderPath(path)) return;
  e.waitUntil((async () => {
    const windows = await self.clients.matchAll({type:'window', includeUncontrolled:true});
    const current = windows.find(client => new URL(client.url).pathname === path);
    if (current) return current.focus();
    return self.clients.openWindow(path);
  })());
});
