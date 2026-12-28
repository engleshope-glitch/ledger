/* 가계부 v2.49.2 — Network-first 서비스 워커 (GitHub Pages 하위 경로 대응 · 상대경로 ./)
   · 새 버전을 올리면 새로고침 한 번으로 바로 반영된다(캐시가 옛 화면을 붙잡지 않는다).
   · install → 앱 껍데기를 미리 받아 두고 skipWaiting, activate → 옛 캐시 삭제 + clients.claim.
   · fetch 핸들러가 있어야 Chrome·삼성 인터넷의 '홈 화면에 추가'(PWA 설치) 요건을 통과한다.
   · 모든 GET: 네트워크 우선 → 성공하면 캐시 갱신, 실패(오프라인)하면 캐시로 대신 응답.
   · v2.49.2 — 뒤로가기 2번 종료 가드: CloseWatcher 지원 브라우저(삼성 인터넷 28+ · Chrome 126+)는 공식 CloseWatcher API 우선(로드 때 미생성 · 신뢰 입력에서 생성 · close 시 2초 알약 토스트 · history.pushState 미사용), 미지원 브라우저는 v2.49.1 history 폴백 유지 · 캐시 갱신.
   · v2.49.1 — 뒤로가기 2번 종료 가드: 페이지 로드 때 pushState 금지 · 실제 사용자 입력(e.isTrusted)에서만 { __dbExit: 1, t: 1 } 가드를 새로 쌓음(삼성 인터넷·Android Chrome 의 skippable 히스토리 엔트리 대응) · 캐시 갱신.
   · v2.49 — 카드별 대금 출금 방식(자동 계산 출금 · 직접 기록/실제 출금) · 카드결제출금 내역은 소비 합계에 이중으로 더하지 않고 결제계좌에서 실제 금액만 차감 · 카드대금 출금 알림 이중 차감 차단 · 캐시 갱신.
   · v2.48.1 — 뒤로가기 2번 종료 가드 공통 사양 정비: 첫 뒤로가기에 가드 { __dbExit: 1 } 재설치 + 토스트 '한 번 더 누르면 종료됩니다'(2초) · 2초 안 두 번째 뒤로가기는 history.back() 으로 종료 · 캐시 갱신.
   · v2.48 — 카드 알림 구독·고정지출 중복 방지 강화: 알림 원문 전체 검색 · 결제수단+금액+결제일(±1일) 보조 매칭 · 가맹점 접두어 정리 · 톡서랍 별칭.
   · v2.47 — 결산 요약에 4칸 예산 요약(월 예산 · 남은 금액 · 하루 권장 · 일평균)과 분류별 예산 진행 바를 추가.
   · v2.46 — 구독·고정지출과 겹치는 카드 결제 알림은 내역에 넣지 않고 건너뛴다(중복 집계 방지).
   · v2.45 — 동기화 상태에 '재로그인 필요(auth)' 추가(토큰 만료를 오프라인과 구분).
   · v2.44 — Pretendard 자체 호스팅: fonts/pretendard-variable.css 를 미리 받고, woff2 조각은
     화면에 나온 글자의 범위(unicode-range)만 브라우저가 요청할 때마다 위 fetch 핸들러가 캐시한다. */
const CACHE = 'ledger-v2.49.2';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './fonts/pretendard-variable.css',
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
