/* 가계부 v2.32 — Network-first 서비스 워커 (GitHub Pages 하위 경로 대응 · 상대경로 ./)
   · 새 버전을 올리면 새로고침 한 번으로 바로 반영된다(캐시가 옛 화면을 붙잡지 않는다).
   · install → 앱 껍데기를 미리 받아 두고 skipWaiting, activate → 옛 캐시 삭제 + clients.claim.
   · fetch 핸들러가 있어야 Chrome·삼성 인터넷의 '홈 화면에 추가'(PWA 설치) 요건을 통과한다.
   · 모든 GET: 네트워크 우선 → 성공하면 캐시 갱신, 실패(오프라인)하면 캐시로 대신 응답. */
const CACHE = 'ledger-v2.32';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;

  /* 네트워크 우선 — 받아 오면 캐시를 새 내용으로 갈아 끼운다 */
  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          const key = req.mode === 'navigate' ? './index.html' : req;
          caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => {
        /* 오프라인 — 캐시 폴백 (화면 이동은 index.html) */
        const key = req.mode === 'navigate' ? './index.html' : req;
        return caches.match(key).then((hit) => hit || (req.mode === 'navigate' ? caches.match('./') : undefined));
      })
  );
});
