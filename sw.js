/* 가계부 서비스 워커 — 설치형 앱(WebAPK) 최소 구성
 *
 * 원칙
 *  - 다른 출처(Supabase 등 API·CDN) 요청은 아예 가로채지 않고 그대로 통과시킨다.
 *    → 로그인·동기화·데이터 요청은 캐시되지도, 지연되지도 않는다.
 *  - 같은 출처는 network-first: 새 배포를 항상 먼저 받아오고, 오프라인일 때만 캐시를 쓴다.
 *  - 새 버전은 skipWaiting() + clients.claim() 으로 바로 활성화된다.
 */
var CACHE = 'ledger-shell-v1';
var PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './icon-180.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil((async function () {
    try {
      var cache = await caches.open(CACHE);
      await cache.addAll(PRECACHE);
    } catch (e) {
      /* 프리캐시가 일부 실패해도 설치는 계속 진행한다 (오프라인 지원만 줄어듦) */
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    var keys = await caches.keys();
    await Promise.all(keys.map(function (key) {
      return key === CACHE ? null : caches.delete(key);
    }));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;                 // 쓰기 요청은 손대지 않는다
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;  // 외부 API(Supabase 등)는 그대로 통과
  if (url.pathname.slice(-6) === '/sw.js') return;  // 워커 자신은 캐시하지 않는다
  event.respondWith(networkFirst(req));
});

async function networkFirst(req) {
  var cache = await caches.open(CACHE);
  try {
    var res = await fetch(req, { cache: 'no-store' });
    if (res && res.status === 200 && res.type === 'basic') {
      try { await cache.put(req, res.clone()); } catch (e) { /* 캐시 불가 응답은 넘어감 */ }
    }
    return res;
  } catch (err) {
    var hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') {
      var shell = (await cache.match('./index.html')) || (await cache.match('./'));
      if (shell) return shell;
    }
    throw err;
  }
}
