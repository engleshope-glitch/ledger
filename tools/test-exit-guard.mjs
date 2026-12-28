#!/usr/bin/env node
/**
 * 가계부 v2.49.1 — 뒤로가기 2번 종료 가드 정적 검사 + 신뢰할 수 있는 사용자 입력(user gesture) 동작 검사 + 인라인 스크립트 문법 검사
 *
 * 실행:  node tools/test-exit-guard.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(resolve(here, '../index.html'), 'utf8');
const sw = readFileSync(resolve(here, '../sw.js'), 'utf8');

let passed = 0;
const failures = [];
function check(name, fn) {
  try { fn(); passed++; } catch (e) { failures.push(`${name} — ${e.message}`); }
}
function ok(v, label) { if (!v) throw new Error(label || '거짓'); }
function has(src, needle, label) { if (src.indexOf(needle) < 0) throw new Error(`없음: ${label || needle}`); }
function notHas(src, needle, label) { if (src.indexOf(needle) >= 0) throw new Error(`남아 있음: ${label || needle}`); }

/* ---- 버전 · SW 캐시 ---- */
check('APP_VERSION 2.49.1', () => has(html, "var APP_VERSION = '2.49.1';"));
check("sw.js CACHE 'ledger-v2.49.1'", () => has(sw, "const CACHE = 'ledger-v2.49.1';"));
check('sw.js에 옛 캐시 이름 없음', () => {
  notHas(sw, "const CACHE = 'ledger-v2.49';");
  notHas(sw, "const CACHE = 'ledger-v2.48.1';");
});

/* ---- 공통 사양: 문구 · 가드 state · URL 유지 · 2초 · history.back ---- */
check('종료 토스트 문구', () => has(html, "var EXIT_GUARD_TOAST = '한 번 더 누르면 종료됩니다';"));
check('옛 토스트 문구 없음', () => notHas(html, '한 번 더 뒤로가기를 누르면 종료됩니다'));
check('가드 노출 2000ms', () => has(html, 'var EXIT_GUARD_MS = 2000;'));
check("가드 state { __dbExit: 1, t: 1 } + 현재 URL 유지", () => has(html, "history.pushState({ __dbExit: 1, t: 1 }, '', location.href);"));
check('옛 가드 state 없음', () => notHas(html, '__backExitGuard'));
check('두 번째 뒤로가기 history.back()', () => {
  const at = html.indexOf('function exitGuardOnPop()');
  ok(at >= 0, 'exitGuardOnPop 없음');
  const end = html.indexOf('/* ================= 카드 결제 알림 자동 입력', at);
  const body = html.slice(at, end > at ? end : at + 2500);
  has(body, 'if (exitGuard.armed) {');
  has(body, 'history.back();');
});
check('모달·시트 우선(종료 토스트 없이 한 단계 닫기)', () => {
  const at = html.indexOf('function exitGuardOnPop()');
  const body = html.slice(at, at + 2500);
  ok(body.indexOf('if (state.modal) {') >= 0, '모달 분기 없음');
  ok(body.indexOf('if (state.modal) {') < body.indexOf('if (exitGuard.armed) {'), '모달 분기가 armed 분기보다 먼저');
  ok(body.indexOf('dismissModal();') > body.indexOf('if (state.modal) {') && body.indexOf('dismissModal();') < body.indexOf('if (exitGuard.armed) {'), '모달 분기에서 dismissModal');
  ok(body.indexOf('exitGuardArm();') > body.indexOf('if (exitGuard.armed) {'), '토스트는 메인 화면 첫 뒤로가기에서만');
});
check('토스트 2초·db-exit 클래스', () => has(html, "toast(EXIT_GUARD_TOAST, EXIT_GUARD_MS, 'db-exit');"));
check('toast() 가 시간·클래스를 받는다', () => {
  has(html, 'function toast(msg, ms, cls){');
  has(html, "el.classList.toggle('db-exit', cls === 'db-exit');");
  has(html, 'ms || 2200');
});
check('다크 반투명 알약 CSS + pointer-events none', () => {
  const at = html.indexOf('#toast.db-exit{');
  ok(at >= 0, '#toast.db-exit 없음');
  const line = html.slice(html.lastIndexOf('#toast{', at), html.indexOf('\n', at));
  has(line, 'background:rgba(17,24,39,.88)');
  has(line, 'border-radius:999px');
  has(html.slice(html.indexOf('#toast{'), html.indexOf('#toast{') + 400), 'pointer-events:none');
});
check('APK(WebView)에서는 가드 없음', () => {
  const at = html.indexOf('function exitGuardPush(trusted){');
  has(html.slice(at, at + 200), 'if (isNativeApp()) return;');
  has(html, 'window.__ledgerExitGuard = function(){');
  has(html, 'trusted: !!exitGuard.trusted');
});

/* ---- v2.49.1 · 신뢰할 수 있는 사용자 입력(user gesture) 규칙 ---- */
check('exitGuard 상태에 trusted: false 초기값', () => has(html, 'var exitGuard = { on: false, armed: false, trusted: false, timer: null };'));
check('입력 목록: pointerdown · touchstart · touchend · click · keydown', () => {
  has(html, "var EXIT_GUARD_INPUTS = ['pointerdown', 'touchstart', 'touchend', 'click', 'keydown'];");
});
check('exitGuardOnInput: e.isTrusted 거짓 입력 무시', () => {
  const at = html.indexOf('function exitGuardOnInput(ev){');
  ok(at >= 0, 'exitGuardOnInput 없음');
  const body = html.slice(at, at + 900);
  has(body, 'if (!ev || ev.isTrusted === false) return;');
  has(body, 'if (exitGuard.on && exitGuard.trusted) return;');
  has(body, 'navigator.userActivation');
  has(body, 'exitGuardActivated()');
  has(body, 'exitGuardPush(true);');
});
check('입력 리스너 5종 등록(capture · passive)', () => {
  has(html, "document.addEventListener(EXIT_GUARD_INPUTS[egi], exitGuardOnInput, { capture: true, passive: true });");
});
check('로드(init) 시점에는 exitGuardEnsure/pushState 를 부르지 않는다', () => {
  const at = html.indexOf('function init(){');
  ok(at >= 0, 'init 없음');
  const end = html.indexOf('/* 홈 화면에 추가', at);
  const body = html.slice(at, end > at ? end : at + 6000);
  notHas(body, 'exitGuardEnsure();');
  notHas(body, 'exitGuardPush(');
  has(body, 'exitGuardOnInput');
});
check('exitGuardEnsure 는 사용자 활성화(hasBeenActive) 없이는 쌓지 않는다', () => {
  const at = html.indexOf('function exitGuardEnsure(){');
  ok(at >= 0, 'exitGuardEnsure 없음');
  const body = html.slice(at, at + 260);
  has(body, 'if (!exitGuardActivated()) return;');
  has(body, 'exitGuardPush(true);');
});

/* ---- 동작 검사: 가상 history · navigator 로 exitGuard 블록을 실행 ---- */
function loadGuard(initialActivated) {
  const at = html.indexOf('var EXIT_GUARD_MS = 2000;');
  const end = html.indexOf('/* ================= 카드 결제 알림 자동 입력', at);
  ok(at >= 0 && end > at, 'exitGuard 블록을 찾지 못함');
  const code = html.slice(at, end) + '\n;({ exitGuard, exitGuardPush, exitGuardDisarm, exitGuardEnsure, exitGuardArm, exitGuardOnPop, exitGuardOnInput, exitGuardActivated, EXIT_GUARD_TOAST, EXIT_GUARD_MS });';
  const hist = {
    stack: [{ state: null, url: 'https://engleshope-glitch.github.io/ledger/' }],
    idx: 0,
    length: 1,
    pushCalls: 0,
    backCalls: 0,
  };
  hist.pushState = function (st, title, url) {
    hist.stack = hist.stack.slice(0, hist.idx + 1);
    hist.stack.push({ state: st, url: String(url) });
    hist.idx = hist.stack.length - 1;
    hist.length = hist.stack.length;
    hist.pushCalls += 1;
  };
  hist.back = function () { hist.backCalls += 1; if (hist.idx > 0) hist.idx -= 1; };
  const timers = [];
  const toasts = [];
  const state = { modal: null };
  const nav = { userActivation: { hasBeenActive: !!initialActivated } };
  const ctx = {
    isNativeApp: () => false,
    state,
    dismissModal: () => { state.modal = null; },
    toast: (msg, ms, cls) => { toasts.push({ msg, ms, cls }); },
    location: { href: 'https://engleshope-glitch.github.io/ledger/' },
    history: hist,
    navigator: nav,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    EXIT_GUARD_MS: 2000,
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { g: ctx, hist, nav, timers, toasts, state };
}
function fire(env, type, trusted) {
  env.g.exitGuardOnInput({ type, isTrusted: trusted === undefined ? true : trusted });
}

check('로드 직후: trusted:false · on:false · pushState 없음(history.length 1 그대로)', () => {
  const env = loadGuard(false);
  ok(env.g.exitGuard.on === false, 'on');
  ok(env.g.exitGuard.trusted === false, 'trusted');
  ok(env.hist.pushCalls === 0, `push ${env.hist.pushCalls}`);
  ok(env.hist.length === 1, `length ${env.hist.length}`);
});
check('비신뢰(isTrusted:false) 입력: 쌓지 않음', () => {
  const env = loadGuard(true);
  fire(env, 'click', false);
  fire(env, 'pointerdown', false);
  ok(env.hist.pushCalls === 0 && env.g.exitGuard.trusted === false, `push ${env.hist.pushCalls}`);
});
check('hasBeenActive:false 인 pointerdown: 아직 쌓지 않음(기기·버전 차이 대비)', () => {
  const env = loadGuard(false);
  fire(env, 'pointerdown', true);
  ok(env.hist.pushCalls === 0 && env.g.exitGuard.trusted === false, `push ${env.hist.pushCalls}`);
  env.nav.userActivation.hasBeenActive = true;
  fire(env, 'touchend', true);
  ok(env.hist.pushCalls === 1 && env.g.exitGuard.on === true && env.g.exitGuard.trusted === true, `push ${env.hist.pushCalls}`);
});
check('첫 신뢰 click: trusted:true + history.length 정확히 +1', () => {
  const env = loadGuard(false);
  const before = env.hist.length;
  env.nav.userActivation.hasBeenActive = true;
  fire(env, 'click', true);
  ok(env.g.exitGuard.trusted === true && env.g.exitGuard.on === true, 'trusted/on');
  ok(env.hist.length === before + 1, `length ${before} → ${env.hist.length}`);
  ok(env.hist.stack[env.hist.idx].state && env.hist.stack[env.hist.idx].state.__dbExit === 1, 'state');
});
check('신뢰 입력이 이미 있으면 2차·3차 click 중복 push 0', () => {
  const env = loadGuard(true);
  fire(env, 'pointerdown', true);
  const calls = env.hist.pushCalls;
  const len = env.hist.length;
  fire(env, 'click', true);
  fire(env, 'keydown', true);
  fire(env, 'touchend', true);
  ok(env.hist.pushCalls === calls && env.hist.length === len, `push ${env.hist.pushCalls} length ${env.hist.length}`);
});
check('1차 뒤로가기: 가드 재설치 + trusted 유지 + 토스트 · 2차 뒤로가기: history.back() 이탈', () => {
  const env = loadGuard(true);
  fire(env, 'click', true);
  ok(env.hist.length === 2, `첫 가드 후 length ${env.hist.length}`);
  const calls0 = env.hist.pushCalls;
  /* 1차 뒤로가기 — popstate */
  env.hist.idx -= 1;
  env.g.exitGuardOnPop();
  ok(env.g.exitGuard.on === true && env.g.exitGuard.trusted === true, '가드 재설치');
  ok(env.g.exitGuard.armed === true, 'armed');
  ok(env.hist.pushCalls === calls0 + 1 && env.hist.idx === 1, `가드 재설치 push ${env.hist.pushCalls} idx ${env.hist.idx}`);
  ok(env.toasts.length === 1 && env.toasts[0].msg === '한 번 더 누르면 종료됩니다' && env.toasts[0].cls === 'db-exit' && env.toasts[0].ms === 2000, JSON.stringify(env.toasts[0]));
  /* 2차 뒤로가기 — 2초 안 */
  env.hist.idx -= 1;
  env.g.exitGuardOnPop();
  ok(env.hist.backCalls === 1, `backCalls ${env.hist.backCalls}`);
  ok(env.g.exitGuard.armed === false, 'armed 해제');
  ok(env.hist.pushCalls === calls0 + 1, `2차 뒤로가기는 재push 없음 ${env.hist.pushCalls}`);
});
check('2초 지나면 다시 첫 뒤로가기로 취급(토스트 재표시)', () => {
  const env = loadGuard(true);
  fire(env, 'click', true);
  env.hist.idx -= 1;
  env.g.exitGuardOnPop();
  ok(env.timers.length === 1 && env.timers[0].ms === 2000, '타이머');
  env.timers[0].fn();   /* 2초 경과 */
  ok(env.g.exitGuard.armed === false, 'armed 해제');
  env.hist.idx -= 1;
  env.g.exitGuardOnPop();
  ok(env.toasts.length === 2 && env.g.exitGuard.armed === true, `toasts ${env.toasts.length}`);
});
check('모달 열림: 뒤로가기 → 모달만 닫고 가드 재설치(토스트 없음)', () => {
  const env = loadGuard(true);
  fire(env, 'click', true);
  env.state.modal = { type: 'entry' };
  env.hist.idx -= 1;
  env.g.exitGuardOnPop();
  ok(env.state.modal === null, '모달 닫힘');
  ok(env.toasts.length === 0, '토스트 없음');
  ok(env.g.exitGuard.on === true && env.g.exitGuard.trusted === true && env.g.exitGuard.armed === false, '가드 재설치');
});

/* ---- 인라인 스크립트 · sw.js 문법 ---- */
check('인라인 <script> 문법', () => {
  const re = /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi;
  let m, n = 0;
  while ((m = re.exec(html))) {
    if (/type=["'](application\/(ld\+)?json|text\/template)["']/i.test(m[1])) continue;
    n += 1;
    try { new Function(m[2]); } catch (e) { throw new Error(`스크립트 #${n}: ${e.message}`); }
  }
  ok(n > 0, '인라인 스크립트 없음');
});
check('sw.js 문법', () => { new Function(sw); });

if (failures.length) {
  console.error(`✗ 뒤로가기 가드 검사 실패 ${failures.length}건`);
  for (const f of failures) console.error('  - ' + f);
  process.exit(1);
}
console.log(`✓ 뒤로가기 가드 정적·동작 검사 ${passed}건 통과 (v2.49.1)`);
