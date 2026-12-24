// 화면(index.html)과 아이콘을 폰에 저장해 두고, 다음에 열 때 바로 보여줘요.
// 보여주는 동안 뒤에서 새 화면을 받아 두니까, 화면을 고치면 그다음 번에 열 때 바뀌어요.
// 체험단 자료(data/)는 여기서 건드리지 않아요. index.html 이 항상 최신인지 확인해요.
const CACHE = 'chehumdan-shell';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const page = e.request.mode === 'navigate' && (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html'));
  if (!page && !/\/icons\/|\.webmanifest$/.test(url.pathname)) return;
  const key = page ? new URL('./', self.registration.scope).href : url.href;
  const update = fetch(key, { cache: 'no-cache' }).then(async (res) => {
    if (res.ok) await (await caches.open(CACHE)).put(key, res.clone());
    return res;
  });
  e.waitUntil(update.catch(() => {}));
  e.respondWith(caches.open(CACHE).then((c) => c.match(key)).then((hit) => hit || update));
});
