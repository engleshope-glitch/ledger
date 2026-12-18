#!/usr/bin/env node
/**
 * 가계부 웹 화면의 실시간 WebSocket 동기화 엔진 테스트 (v2.41)
 *
 * `index.html` 의 CLOUD SYNC 엔진 구간(`var SYNC_URL` ~ `var MACRODROID_SQL`)을 그대로 읽어
 * Node 에서 평가한 뒤, 가짜 시계·가짜 HTTP·가짜 WebSocket 을 주입해 검사한다.
 * 화면 코드를 복사하지 않으므로 실제 배포되는 엔진을 그대로 테스트한다.
 *
 * 실행:  node tools/test-realtime.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const htmlPath = resolve(here, '../index.html');
const html = readFileSync(htmlPath, 'utf8');

const startAt = html.indexOf('var SYNC_URL = ');
const endAt = html.indexOf('var MACRODROID_SQL');
if (startAt < 0 || endAt < 0 || endAt < startAt) {
  console.error('index.html 에서 CLOUD SYNC 엔진 구간을 찾지 못했습니다.');
  process.exit(2);
}
const code = html.slice(startAt, endAt);
const C = new Function(`${code}\nreturn { createSyncEngine, planSync, authSessionFrom, SYNC_URL, SYNC_KEY, AUTH_KEY, SYNC_DELAY, SYNC_PULL_EVERY, SYNC_PUSH_SLACK, SYNC_WS };`)();

let passed = 0;
const failures = [];
async function check(name, fn) {
  try { await fn(); passed++; }
  catch (e) { failures.push(`${name} — ${e.message}`); }
}
function eq(actual, expected, label) {
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${label || '값'} : 기대 ${b}, 실제 ${a}`);
}
function ok(v, label) { if (!v) throw new Error(`${label || '참'} 이 거짓`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const UID = '11111111-2222-4333-8444-555555555555';
const TABLE = 'ledger_state';
const AUTH_KEY = C.AUTH_KEY;

function makeData(text, stamp) {
  return {
    version: 1,
    meta: { updatedAt: stamp },
    entries: [{
      id: 'e_' + text, date: '2026-12-18', type: 'expense', category: '식비/카페',
      method: '현대카드', account: '', amount: 4500, memo: text, createdAt: stamp
    }],
    fixed: [], subs: [], installments: [], adjusts: [], stocks: [], accounts: [], goals: []
  };
}
function makeStorage(seed) {
  const map = Object.assign({}, seed || {});
  return {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null),
    setItem: (k, v) => { map[k] = String(v); },
    removeItem: (k) => { delete map[k]; },
    _map: map
  };
}

/* ───────── 실시간 타이머(setTimeout) 기반 엔진 ───────── */
function makeEngine(opts) {
  const o = opts || {};
  let clockT = Date.parse('2026-12-18T00:00:00.000Z');
  const session = {
    access_token: 'token-abc',
    refresh_token: 'refresh-abc',
    user_id: UID,
    email: 'a@b.c',
    token_type: 'bearer',
    expires_at: clockT + 3600000,
    last_synced_at: o.lastSyncedAt || '2026-12-17T00:00:00.000Z'
  };
  const storage = makeStorage({ [AUTH_KEY]: JSON.stringify(session) });
  let data = o.data || makeData('처음', '2026-12-17T00:00:00.000Z');
  const ctl = {
    gets: 0,
    posts: [],
    setData: 0,
    applied: 0,
    sockets: [],
    sent: [],
    statuses: [],
    remote: o.remote !== undefined ? o.remote : { data: makeData('처음', '2026-12-17T00:00:00.000Z'), updated_at: '2026-12-17T00:00:00.000Z' },
    postStatus: o.postStatus || 201
  };
  const transport = {
    send(sp, cb) {
      if (sp.method === 'GET') {
        ctl.gets += 1;
        const rows = ctl.remote ? [{ data: ctl.remote.data, updated_at: ctl.remote.updated_at }] : [];
        setTimeout(() => cb({ ok: true, status: 200, data: rows }), 0);
        return;
      }
      if (sp.method === 'POST') {
        const body = JSON.parse(sp.body || '{}');
        ctl.posts.push(body);
        setTimeout(() => cb({ ok: ctl.postStatus < 400, status: ctl.postStatus, data: ctl.postStatus < 400 ? [body] : { message: 'nope' } }), 0);
        return;
      }
      setTimeout(() => cb({ ok: true, status: 200, data: [] }), 0);
    }
  };
  function FakeWS(url) {
    this.url = url;
    this.readyState = 0;
    ctl.sockets.push(this);
    const self = this;
    setTimeout(() => { self.readyState = 1; if (self.onopen) self.onopen(); }, 0);
  }
  FakeWS.prototype.send = function (t) {
    const msg = JSON.parse(t);
    ctl.sent.push(msg);
  };
  FakeWS.prototype.close = function () {
    this.readyState = 3;
    if (this.onclose) this.onclose();
  };
  ctl.serverSend = (obj) => {
    const s = ctl.sockets[ctl.sockets.length - 1];
    if (s && s.onmessage) s.onmessage({ data: JSON.stringify(obj) });
  };
  ctl.joinMsg = () => ctl.sent.filter((m) => m.event === 'phx_join').slice(-1)[0];
  ctl.makeLive = async () => {
    await sleep(15);
    ctl.serverSend({ ref: '1', event: 'phx_reply', payload: { status: 'ok', response: { postgres_changes: [] } } });
    ctl.serverSend({ ref: null, event: 'system', payload: { status: 'ok', message: 'Subscribed to PostgreSQL' } });
    await sleep(15);
  };
  const engine = C.createSyncEngine({
    storage,
    getData: () => data,
    setData: (d) => { ctl.setData += 1; data = d; },
    isPristine: () => false,
    onStatus: (s) => { ctl.statuses.push(s); },
    onRemoteApplied: () => { ctl.applied += 1; },
    transport,
    webSocket: FakeWS,
    now: () => new Date(clockT),
    delay: o.delay === undefined ? 20 : o.delay,
    pullEvery: o.pullEvery === undefined ? 50 : o.pullEvery
  });
  ctl.advance = (ms) => { clockT += ms; };
  ctl.getData = () => data;
  return { engine, ctl };
}

/* ───────────────────── 1. 상수 ───────────────────── */
await check('상수 — 저장 디바운스 300ms · 백오프 2.5초→60초 상한 · 백업 폴링 90초', async () => {
  eq(C.SYNC_DELAY, 300, 'SYNC_DELAY');
  eq(C.SYNC_WS.BACKOFF_BASE, 2500, 'BACKOFF_BASE');
  eq(C.SYNC_WS.BACKOFF_MAX, 60000, 'BACKOFF_MAX');
  eq(C.SYNC_WS.PULL_DEBOUNCE, 120, 'PULL_DEBOUNCE');
  eq(C.SYNC_WS.BACKUP_PULL, 90000, 'BACKUP_PULL');
  eq(C.SYNC_WS.HEARTBEAT, 25000, 'HEARTBEAT');
});

await check('planSync — 자기 메아리(updated_at ≤ last_synced_at+1.5s)는 none, 새 변경은 pull', async () => {
  const lt = '2026-12-18T00:00:00.000Z';
  eq(C.planSync({ data: makeData('x', lt), updated_at: lt }, { lastSyncedAt: lt, dirty: false, pristine: false }), 'none');
  eq(C.planSync({ data: makeData('x', lt), updated_at: '2026-12-18T00:00:01.000Z' }, { lastSyncedAt: lt, dirty: false, pristine: false }), 'none');
  eq(C.planSync({ data: makeData('x', lt), updated_at: '2026-12-18T00:00:02.000Z' }, { lastSyncedAt: lt, dirty: false, pristine: false }), 'pull');
  eq(C.planSync({ data: makeData('x', lt), updated_at: lt }, { lastSyncedAt: lt, dirty: true, pristine: false }), 'push');
});

/* ───────────────────── 2. 연결 ───────────────────── */
await check('연결 — realtime URL · phx_join 토픽/필터 · 하트비트 즉시 1회 · live 상태', async () => {
  const { engine, ctl } = makeEngine();
  engine.start();
  await sleep(40);
  ok(ctl.sockets.length === 1, '소켓을 열지 않았다: ' + ctl.sockets.length);
  const url = ctl.sockets[0].url;
  ok(url.indexOf('wss://zzrgjdzybrjemkorrlmj.supabase.co/realtime/v1/websocket') === 0, 'url: ' + url);
  ok(url.indexOf('apikey=') > 0 && url.indexOf('vsn=1.0.0') > 0, 'apikey/vsn 없음: ' + url);
  ok(url.indexOf('access_token=token-abc') > 0, 'access_token 없음: ' + url);
  const j = ctl.joinMsg();
  ok(j, 'phx_join 을 보내지 않았다');
  eq(j.topic, 'realtime:public:' + TABLE + ':user_id=eq.' + UID, 'topic');
  const ch = j.payload.config.postgres_changes[0];
  eq([ch.event, ch.schema, ch.table, ch.filter], ['*', 'public', TABLE, 'user_id=eq.' + UID], 'postgres_changes 설정');
  eq(j.ref, j.join_ref, 'ref/join_ref');
  const hb = ctl.sent.filter((m) => m.event === 'heartbeat');
  ok(hb.length >= 1 && hb[0].topic === 'phoenix', 'heartbeat 없음');
  eq(engine.realtimeState(), 'connecting', '연결 직후 상태');
  await ctl.makeLive();
  eq(engine.realtimeState(), 'live', 'live 상태');
  engine.stopRealtime();
});

/* ───────────────────── 3. 이벤트 → pull ───────────────────── */
await check('실시간 이벤트(INSERT) → 즉시 pull 1회 + setData/onRemoteApplied', async () => {
  const { engine, ctl } = makeEngine();
  engine.start();
  await ctl.makeLive();
  ctl.remote = { data: makeData('다른 기기 지출', '2026-12-18T00:05:00.000Z'), updated_at: '2026-12-18T00:05:00.000Z' };
  const before = ctl.gets;
  ctl.serverSend({
    event: 'postgres_changes',
    payload: { eventType: 'INSERT', schema: 'public', table: TABLE, record: { user_id: UID, updated_at: '2026-12-18T00:05:00.000Z' }, old_record: null }
  });
  await sleep(350);
  eq(ctl.gets - before, 1, 'pull 횟수');
  eq([ctl.setData, ctl.applied], [1, 1], 'setData/applied');
  ok(ctl.getData().entries.some((e) => e.memo === '다른 기기 지출'), '데이터가 갱신되지 않았다');
  ok(!!engine.realtimeLastEventAt(), 'realtimeLastEventAt 이 비었다');
  engine.stopRealtime();
});

await check('이벤트가 몰려도 pull 은 한 번 (120ms 디바운스)', async () => {
  const { engine, ctl } = makeEngine();
  engine.start();
  await ctl.makeLive();
  ctl.remote = { data: makeData('몰려온 지출', '2026-12-18T00:06:00.000Z'), updated_at: '2026-12-18T00:06:00.000Z' };
  const before = ctl.gets;
  for (let i = 0; i < 5; i++) {
    ctl.serverSend({ event: 'postgres_changes', payload: { eventType: 'UPDATE', record: { user_id: UID, updated_at: '2026-12-18T00:06:00.000Z' } } });
  }
  await sleep(350);
  eq(ctl.gets - before, 1, 'pull 횟수');
  engine.stopRealtime();
});

await check('다른 계정 줄 이벤트는 무시', async () => {
  const { engine, ctl } = makeEngine();
  engine.start();
  await ctl.makeLive();
  const before = ctl.gets;
  ctl.serverSend({ event: 'postgres_changes', payload: { eventType: 'UPDATE', record: { user_id: 'other-user' } } });
  await sleep(250);
  eq(ctl.gets - before, 0, 'pull 횟수');
  engine.stopRealtime();
});

await check('DELETE 이벤트도 pull 을 부른다', async () => {
  const { engine, ctl } = makeEngine();
  engine.start();
  await ctl.makeLive();
  ctl.remote = { data: makeData('지운 뒤', '2026-12-18T00:08:00.000Z'), updated_at: '2026-12-18T00:08:00.000Z' };
  const before = ctl.gets;
  ctl.serverSend({ event: 'postgres_changes', payload: { eventType: 'DELETE', record: null, old_record: { user_id: UID } } });
  await sleep(350);
  eq(ctl.gets - before, 1, 'DELETE pull 횟수');
  engine.stopRealtime();
});

/* ───────────────────── 4. 에코 무시 · dirty ───────────────────── */
await check('updated_at 에코 무시 — 방금 올린 변경이 되돌아와도 다시 세팅하지 않는다(깜빡임 없음)', async () => {
  const { engine, ctl } = makeEngine();
  engine.start();
  await ctl.makeLive();
  const postsBefore = ctl.posts.length;
  engine.touch();
  await sleep(120);
  eq(ctl.posts.length - postsBefore, 1, '올리기 횟수');
  const posted = ctl.posts[ctl.posts.length - 1];
  ctl.remote = { data: posted.data, updated_at: posted.updated_at };
  const getsBefore = ctl.gets;
  const setBefore = ctl.setData;
  ctl.serverSend({ event: 'postgres_changes', payload: { eventType: 'UPDATE', record: { user_id: UID, updated_at: posted.updated_at } } });
  await sleep(350);
  eq(ctl.gets - getsBefore, 1, '에코 pull 횟수');
  eq(ctl.setData - setBefore, 0, '에코로 setData 함');
  eq(ctl.applied, 0, 'onRemoteApplied 호출');
  engine.stopRealtime();
});

await check('이 기기 변경이 아직 안 올라갔으면(dirty) 실시간 pull 을 하지 않는다', async () => {
  const { engine, ctl } = makeEngine({ postStatus: 500 });
  engine.start();
  await ctl.makeLive();
  engine.touch();
  await sleep(120);
  eq(ctl.posts.length, 1, '올리기 시도');
  ctl.remote = { data: makeData('원격 지출', '2026-12-18T00:07:00.000Z'), updated_at: '2026-12-18T00:07:00.000Z' };
  const before = ctl.gets;
  ctl.serverSend({ event: 'postgres_changes', payload: { eventType: 'UPDATE', record: { user_id: UID } } });
  await sleep(350);
  eq(ctl.gets - before, 0, 'dirty 인데 pull 함');
  engine.stopRealtime();
});

/* ───────────────────── 5. 백업 폴링 ───────────────────── */
await check('live 면 폴링은 90초 백업, 끊기면 15초(pullEvery) 폴링 재개', async () => {
  const { engine, ctl } = makeEngine();
  engine.start();
  await ctl.makeLive();
  await sleep(60);
  ctl.advance(20000);            // 20초 지남 — pullEvery(50ms)는 지났지만 live 라 백업(90초)
  let before = ctl.gets;
  engine.autoSync();
  await sleep(80);
  eq(ctl.gets - before, 0, 'live 인데 폴링함');
  ctl.advance(75000);            // 누적 95초 — 백업 폴링 시점
  before = ctl.gets;
  engine.autoSync();
  await sleep(80);
  eq(ctl.gets - before, 1, '90초 백업 폴링이 안 돌았다');
  ctl.sockets[ctl.sockets.length - 1].close();   // 연결 끊김
  await sleep(30);
  ok(engine.realtimeState() !== 'live', '끊겼는데 live: ' + engine.realtimeState());
  ctl.advance(20000);
  before = ctl.gets;
  engine.autoSync();
  await sleep(80);
  eq(ctl.gets - before, 1, '끊긴 뒤 폴링이 안 돌았다');
  engine.stopRealtime();
});

/* ───────────────────── 6. 재연결 · 백오프 ───────────────────── */
await check('끊기면 2.5초 뒤 다시 붙는다(지수 백오프)', async () => {
  const { engine, ctl } = makeEngine();
  engine.start();
  await ctl.makeLive();
  eq(ctl.sockets.length, 1, '처음 소켓');
  ctl.sockets[0].close();
  await sleep(30);
  eq(engine.realtimeState(), 'error', '끊긴 직후 상태');
  eq(ctl.sockets.length, 1, '아직 재연결하면 안 된다');
  await sleep(2600);
  eq(ctl.sockets.length, 2, '2.5초 백오프 재연결');
  engine.stopRealtime();
});

await check('online 복귀 — 대기 중 백오프를 건너뛰고 즉시 재연결(openRealtime)', async () => {
  const { engine, ctl } = makeEngine();
  engine.start();
  await ctl.makeLive();
  ctl.sockets[0].close();
  await sleep(30);
  eq(engine.realtimeState(), 'error', '끊긴 상태');
  eq(ctl.sockets.length, 1, '백오프 대기 중');
  engine.openRealtime();          // window 'online' 핸들러가 부르는 것
  await sleep(40);
  eq(ctl.sockets.length, 2, 'online 즉시 재연결');
  await sleep(2600);              // 예약돼 있던 2.5초 타이머가 남아 있으면 소켓이 3개가 된다
  eq(ctl.sockets.length, 2, '옛 백오프 타이머가 남아 중복 연결했다');
  await ctl.makeLive();
  eq(engine.realtimeState(), 'live', '재연결 후 live');
  engine.stopRealtime();
});

await check('stopRealtime — 소켓을 닫고 상태 off, 재연결 예약도 취소', async () => {
  const { engine, ctl } = makeEngine();
  engine.start();
  await ctl.makeLive();
  ctl.sockets[0].close();
  await sleep(30);
  engine.stopRealtime();
  await sleep(20);
  eq(ctl.sockets[0].readyState, 3, '소켓 닫힘');
  eq(engine.realtimeState(), 'off', '상태 off');
  await sleep(2600);
  eq(ctl.sockets.length, 1, 'stop 후 재연결됨');
});

/* ───────────────── 7. 백오프 상한·무한 재시도 (가짜 스케줄러) ───────────────── */
await check('백오프 2.5s→5s→10s→20s→40s→60s 상한 · 6회 넘어도 포기하지 않고 계속', async () => {
  let clockT = Date.parse('2026-12-18T00:00:00.000Z');
  const session = {
    access_token: 'token-abc', refresh_token: 'r', user_id: UID, email: 'a@b.c',
    token_type: 'bearer', expires_at: clockT + 3600000, last_synced_at: '2026-12-17T00:00:00.000Z'
  };
  const storage = makeStorage({ [AUTH_KEY]: JSON.stringify(session) });
  let data = makeData('처음', '2026-12-17T00:00:00.000Z');
  const sockets = [];
  const sent = [];
  const timers = [];
  function SyncWS(url) {
    this.url = url; this.readyState = 0; sockets.push(this);
    const self = this;
    Promise.resolve().then(() => { if (self.readyState === 0) { self.readyState = 1; if (self.onopen) self.onopen(); } });
  }
  SyncWS.prototype.send = function (t) { sent.push(JSON.parse(t)); };
  SyncWS.prototype.close = function () { this.readyState = 3; if (this.onclose) this.onclose(); };
  const transport = {
    send(sp, cb) {
      if (sp.method === 'GET') { cb({ ok: true, status: 200, data: [{ data, updated_at: '2026-12-17T00:00:00.000Z' }] }); return; }
      cb({ ok: true, status: 201, data: [] });
    }
  };
  const engine = C.createSyncEngine({
    storage, getData: () => data, setData: (d) => { data = d; }, isPristine: () => false,
    transport, webSocket: SyncWS,
    now: () => new Date(clockT),
    schedule: (fn, ms) => { const t = { fn, ms, cancelled: false }; timers.push(t); return t; },
    cancel: (t) => { if (t) t.cancelled = true; }
  });
  const flushMicro = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  const lastRetry = () => timers.filter((t) => !t.cancelled && t.ms >= 2500 && t.ms <= 60000).slice(-1)[0];
  const fire = async (t) => { t.cancelled = true; t.fn(); await flushMicro(); };

  engine.start();
  await flushMicro();
  eq(sockets.length, 1, '첫 소켓');
  // 조인 성공 → live
  sockets[0].onmessage({ data: JSON.stringify({ ref: '1', event: 'phx_reply', payload: { status: 'ok', response: {} } }) });
  eq(engine.realtimeState(), 'live', 'live');

  const delays = [];
  for (let i = 0; i < 8; i++) {
    sockets[sockets.length - 1].close();      // 끊김
    await flushMicro();
    eq(engine.realtimeState(), 'error', '끊김 상태');
    const t = lastRetry();
    ok(t, `${i + 1}번째 재연결 예약이 없다`);
    delays.push(t.ms);
    await fire(t);                            // 예약된 시각이 되면 다시 붙는다
    eq(sockets.length, i + 2, `${i + 1}번째 재연결 소켓`);
    // 다시 붙은 소켓은 아직 join 응답 전(connecting) — 다음 루프에서 또 끊는다
  }
  eq(delays, [2500, 5000, 10000, 20000, 40000, 60000, 60000, 60000], '백오프 간격');
  engine.stopRealtime();
});

/* ───────────────── 8. 로그인/로그아웃 연동 ───────────────── */
await check('signIn 하면 세션을 저장하고 실시간 소켓을 연다 · signOut 하면 닫고 off', async () => {
  let clockT = Date.parse('2026-12-18T00:00:00.000Z');
  const storage = makeStorage({});
  let data = makeData('처음', '2026-12-17T00:00:00.000Z');
  const sockets = [];
  const sent = [];
  function SyncWS(url) {
    this.url = url; this.readyState = 0; sockets.push(this);
    const self = this;
    Promise.resolve().then(() => { if (self.readyState === 0) { self.readyState = 1; if (self.onopen) self.onopen(); } });
  }
  SyncWS.prototype.send = function (t) { sent.push(JSON.parse(t)); };
  SyncWS.prototype.close = function () { this.readyState = 3; if (this.onclose) this.onclose(); };
  const transport = {
    send(sp, cb) {
      if (sp.url.indexOf('/auth/v1/token?grant_type=password') >= 0) {
        cb({ ok: true, status: 200, data: { access_token: 'token-new', refresh_token: 'ref-new', expires_in: 3600, user: { id: UID, email: 'a@b.c' } } });
        return;
      }
      cb({ ok: true, status: 200, data: [] });
    }
  };
  const engine = C.createSyncEngine({
    storage, getData: () => data, setData: (d) => { data = d; }, isPristine: () => false,
    transport, webSocket: SyncWS, now: () => new Date(clockT),
    schedule: (fn) => ({ fn }), cancel: () => {}
  });
  let err = null;
  engine.signIn('a@b.c', 'secret1', (e) => { err = e; });
  ok(!err, 'signIn 오류: ' + JSON.stringify(err));
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  eq(sockets.length, 1, '로그인 후 소켓');
  const j = sent.filter((m) => m.event === 'phx_join').slice(-1)[0];
  ok(j && j.topic === 'realtime:public:' + TABLE + ':user_id=eq.' + UID, 'join topic: ' + (j && j.topic));
  engine.signOut();
  eq(sockets[0].readyState, 3, 'signOut 후 소켓 닫힘');
  eq(engine.realtimeState(), 'off', 'signOut 후 상태');
});

/* ---------------- 결과 ---------------- */
if (failures.length) {
  console.error(`✗ 실시간 동기화 테스트 ${failures.length}건 실패 (통과 ${passed}건)`);
  failures.forEach((f) => console.error('  · ' + f));
  process.exit(1);
}
console.log(`✓ 실시간 WebSocket 동기화 테스트 ${passed}건 통과 (연결·에코 무시·디바운스·백업 폴링·백오프·online 복귀·로그인 연동)`);
