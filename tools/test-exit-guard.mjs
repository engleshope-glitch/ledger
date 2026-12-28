#!/usr/bin/env node
/**
 * 가계부 v2.49.2 — 뒤로가기 2번 종료 가드 정적 검사 + CloseWatcher 모드/신뢰 입력/history 폴백 동작 검사 + 인라인 스크립트 문법 검사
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
check('APP_VERSION 2.49.2', () => has(html, "var APP_VERSION = '2.49.2';"));
check("sw.js CACHE 'ledger-v2.49.2'", () => has(sw, "const CACHE = 'ledger-v2.49.2';"));
check('sw.js에 옛 캐시 이름 없음', () => {
  notHas(sw, "const CACHE = 'ledger-v2.49.1';");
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
  has(html.slice(at, at + 250), 'if (isNativeApp()) return;');
  has(html, 'window.__ledgerExitGuard = function(){');
  has(html, 'trusted: !!exitGuard.trusted');
});

/* ---- v2.49.2 · CloseWatcher 모드 정적 사양 ---- */
check("CloseWatcher 지원 판별: 'CloseWatcher' in window", () => {
  has(html, "function exitGuardHasCW(){");
  has(html, "('CloseWatcher' in window)");
  has(html, "typeof window.CloseWatcher === 'function'");
  has(html, "return exitGuardHasCW() ? 'closewatcher' : 'history';");
  has(html, "if (isNativeApp()) return 'native';");
});
check('CloseWatcher 모드: 생성 시 close 리스너 등록 · 상태 반영', () => {
  const at = html.indexOf('function exitGuardCreateCW(){');
  ok(at >= 0, 'exitGuardCreateCW 없음');
  const end = html.indexOf('function exitGuardPush(trusted){', at);
  const body = html.slice(at, end);
  has(body, 'if (isNativeApp()) return false;');
  has(body, 'if (!exitGuardHasCW()) return false;');
  has(body, 'if (exitGuard.cw || exitGuard.armed) return false;');
  has(body, 'var cw = new window.CloseWatcher();');
  has(body, "cw.addEventListener('close', exitGuardOnCWClose);");
  has(body, 'exitGuard.cw = cw;');
  has(body, 'exitGuard.on = true;');
  has(body, 'exitGuard.trusted = true;');
});
check('CloseWatcher close 처리: cw=null → 모달만 닫기 → armed 해제 → 메인 첫 뒤로가기 토스트', () => {
  const at = html.indexOf('function exitGuardOnCWClose(){');
  ok(at >= 0, 'exitGuardOnCWClose 없음');
  const end = html.indexOf('function exitGuardCreateCW(){', at);
  const body = html.slice(at, end);
  ok(body.indexOf('exitGuard.cw = null;') >= 0, 'cw = null 없음');
  ok(body.indexOf('exitGuard.cw = null;') < body.indexOf('if (state.modal) {'), 'cw=null 이 먼저');
  ok(body.indexOf('if (state.modal) {') < body.indexOf('if (exitGuard.armed) {'), '모달 분기가 armed 보다 먼저');
  ok(body.indexOf('if (exitGuard.armed) {') < body.indexOf('exitGuardArm();'), 'armed 분기가 exitGuardArm 보다 먼저');
  ok(body.indexOf('dismissModal();') > body.indexOf('if (state.modal) {') && body.indexOf('dismissModal();') < body.indexOf('if (exitGuard.armed) {'), '모달 분기에서 dismissModal');
  ok(body.indexOf('exitGuardDisarm();') > body.indexOf('if (state.modal) {') && body.indexOf('exitGuardDisarm();') < body.indexOf('dismissModal();'), '모달 분기에서 exitGuardDisarm 후 dismissModal');
  const armedAt = body.indexOf('if (exitGuard.armed) {');
  const armedBody = body.slice(armedAt, body.indexOf('exitGuardArm();', armedAt));
  has(armedBody, 'exitGuardDisarm();');
  notHas(armedBody, 'toast');
});
check('CloseWatcher 모드에서는 history.pushState 를 절대 쌓지 않는다', () => {
  const p = html.slice(html.indexOf('function exitGuardPush(trusted){'), html.indexOf('function exitGuardDisarm(){'));
  has(p, "if (exitGuardMode() === 'closewatcher') return;");
  ok(p.indexOf("if (exitGuardMode() === 'closewatcher') return;") < p.indexOf('history.pushState('), 'pushState 보다 먼저 막아야 함');
  const pop = html.slice(html.indexOf('function exitGuardOnPop(){'), html.indexOf('function exitGuardOwnsEscape(){'));
  has(pop, "if (exitGuardMode() === 'closewatcher') return;");
  const inp = html.slice(html.indexOf('function exitGuardOnInput(ev){'), html.indexOf('function exitGuardEnsure(){'));
  has(inp, "if (exitGuardMode() === 'closewatcher'){");
  has(inp, 'exitGuardCreateCW();');
});
check('신뢰 입력 규칙: e.isTrusted 거짓 거부 · hasBeenActive 필요 · armed 동안 미생성', () => {
  const inp = html.slice(html.indexOf('function exitGuardOnInput(ev){'), html.indexOf('function exitGuardEnsure(){'));
  has(inp, 'if (!ev || ev.isTrusted === false) return;');
  has(inp, 'if (exitGuard.cw || exitGuard.armed) return;');
  has(inp, 'if (typeof navigator === \'undefined\' || !navigator.userActivation) return;');
  has(inp, 'if (!exitGuardActivated()) return;');
  has(inp, 'exitGuardCreateCW();');
});
check('디버깅 훅 mode · on · armed · trusted · cwActive · state', () => {
  const at = html.indexOf('window.__ledgerExitGuard = function(){');
  ok(at >= 0, '__ledgerExitGuard 없음');
  const body = html.slice(at, at + 500);
  has(body, 'mode: exitGuardMode(),');
  has(body, 'on: !!exitGuard.on,');
  has(body, 'armed: !!exitGuard.armed,');
  has(body, 'trusted: !!exitGuard.trusted,');
  has(body, 'cwActive: !!exitGuard.cw,');
  has(body, 'state: (window.history && window.history.state) || null');
});
check('설정 버전 줄에 v2.49.2 + (CW)/(CW 미지원) 작은 회색 텍스트', () => {
  const at = html.indexOf("cyclePeriodShort() + ' · 버전 ' + APP_VERSION +");
  ok(at >= 0, '설정 버전 줄 없음');
  const line = html.slice(at, html.indexOf("'</div>'", at));
  has(line, "exitGuardHasCW() ? '(CW)' : '(CW 미지원)'");
  has(line, 'color:var(--muted)');
});

/* ---- v2.49.1 · 신뢰할 수 있는 사용자 입력(user gesture) 규칙 (history 폴백) ---- */
check('exitGuard 상태에 trusted: false · cw: null 초기값', () => has(html, 'var exitGuard = { on: false, armed: false, trusted: false, timer: null, cw: null };'));
check('입력 목록: pointerdown · touchstart · touchend · click · keydown', () => {
  has(html, "var EXIT_GUARD_INPUTS = ['pointerdown', 'touchstart', 'touchend', 'click', 'keydown'];");
});
check('exitGuardOnInput: e.isTrusted 거짓 입력 무시', () => {
  const at = html.indexOf('function exitGuardOnInput(ev){');
  ok(at >= 0, 'exitGuardOnInput 없음');
  const body = html.slice(at, at + 1400);
  has(body, 'if (!ev || ev.isTrusted === false) return;');
  has(body, 'if (exitGuard.on && exitGuard.trusted) return;');
  has(body, 'navigator.userActivation');
  has(body, 'exitGuardActivated()');
  has(body, 'exitGuardPush(true);');
});
check('입력 리스너 5종 등록(capture · passive)', () => {
  has(html, "document.addEventListener(EXIT_GUARD_INPUTS[egi], exitGuardOnInput, { capture: true, passive: true });");
});
check('로드(init) 시점에는 exitGuardEnsure/CreateCW/pushState 를 부르지 않는다', () => {
  const at = html.indexOf('function init(){');
  ok(at >= 0, 'init 없음');
  const end = html.indexOf('/* 홈 화면에 추가', at);
  const body = html.slice(at, end > at ? end : at + 6000);
  notHas(body, 'exitGuardEnsure();');
  notHas(body, 'exitGuardCreateCW(');
  notHas(body, 'exitGuardPush(');
  notHas(body, 'exitGuardOnInput(');
});
check('exitGuardEnsure 는 사용자 활성화(hasBeenActive) 없이는 만들지 않는다', () => {
  const at = html.indexOf('function exitGuardEnsure(){');
  ok(at >= 0, 'exitGuardEnsure 없음');
  const end = html.indexOf('function exitGuardArm(){', at);
  const body = html.slice(at, end);
  has(body, 'if (!exitGuardActivated()) return;');
  has(body, 'exitGuardPush(true);');
  has(body, 'exitGuardCreateCW();');
});
check('Escape 키 핸들러는 CW 모드에서 CloseWatcher 가 맡는다', () => {
  has(html, "function exitGuardOwnsEscape(){");
  has(html, "return exitGuardMode() === 'closewatcher' && !!exitGuard.cw;");
  has(html, "if (ev.key === 'Escape' && state.modal && !exitGuardOwnsEscape()) dismissModal();");
});

/* ---- 동작 검사: 가상 history · navigator · 모의 CloseWatcher 로 exitGuard 블록을 실행 ---- */
function loadGuard(initialActivated, opts) {
  opts = opts || {};
  const at = html.indexOf('var EXIT_GUARD_MS = 2000;');
  const end = html.indexOf('/* ================= 카드 결제 알림 자동 입력', at);
  ok(at >= 0 && end > at, 'exitGuard 블록을 찾지 못함');
  const code = html.slice(at, end) + '\n;({ exitGuard, exitGuardHasCW, exitGuardMode, exitGuardActivated, exitGuardOnCWClose, exitGuardCreateCW, exitGuardOwnsEscape, exitGuardPush, exitGuardDisarm, exitGuardEnsure, exitGuardArm, exitGuardOnPop, exitGuardOnInput, EXIT_GUARD_TOAST, EXIT_GUARD_MS });';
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
  const cwInstances = [];
  const ctx = {
    isNativeApp: () => !!opts.native,
    state,
    dismissModal: () => { state.modal = null; },
    toast: (msg, ms, cls) => { toasts.push({ msg, ms, cls }); },
    location: { href: 'https://engleshope-glitch.github.io/ledger/' },
    history: hist,
    navigator: nav,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].cleared = true; },
    EXIT_GUARD_MS: 2000,
  };
  if (opts.closewatcher) {
    ctx.window = {
      CloseWatcher: class MockCloseWatcher {
        constructor() {
          this.listeners = {};
          this.closed = false;
          cwInstances.push(this);
        }
        addEventListener(type, fn) {
          (this.listeners[type] = this.listeners[type] || []).push(fn);
        }
        dispatchClose() {
          if (this.closed) return;
          this.closed = true;
          (this.listeners.close || []).slice().forEach((fn) => fn({ type: 'close' }));
        }
      },
    };
  }
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { g: ctx, hist, nav, timers, toasts, state, cwInstances };
}
function fire(env, type, trusted) {
  env.g.exitGuardOnInput({ type, isTrusted: trusted === undefined ? true : trusted });
}
function runTimer(env, idx) {
  const t = env.timers[idx || 0];
  ok(!!t && !t.cleared, '타이머 없음 또는 해제됨');
  t.fn();
}

check('history 폴백 판별: window 에 CloseWatcher 없으면 history · 네이티브면 native', () => {
  const env = loadGuard(false);
  ok(env.g.exitGuardMode() === 'history', `mode ${env.g.exitGuardMode()}`);
  const envNative = loadGuard(false, { closewatcher: true, native: true });
  ok(envNative.g.exitGuardMode() === 'native', `mode ${envNative.g.exitGuardMode()}`);
});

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

/* ---- v2.49.2 · CloseWatcher 모드 동작 검사 ---- */
check('CW: 로드 직후 watcher 0개 · pushState 0 (활성화 상태여도 로드에서는 미생성)', () => {
  const env = loadGuard(true, { closewatcher: true });
  ok(env.g.exitGuardMode() === 'closewatcher', `mode ${env.g.exitGuardMode()}`);
  ok(env.cwInstances.length === 0, `cw ${env.cwInstances.length}`);
  ok(env.g.exitGuard.cw === null && env.g.exitGuard.on === false && env.g.exitGuard.trusted === false, '초기 상태');
  ok(env.hist.pushCalls === 0 && env.hist.length === 1, `push ${env.hist.pushCalls} len ${env.hist.length}`);
});
check('CW: 비신뢰 입력·hasBeenActive:false 입력은 watcher 미생성', () => {
  const env = loadGuard(false, { closewatcher: true });
  fire(env, 'click', false);
  fire(env, 'pointerdown', false);
  fire(env, 'click', true);   /* hasBeenActive 아직 false */
  ok(env.cwInstances.length === 0 && env.g.exitGuard.cw === null, `cw ${env.cwInstances.length}`);
  env.nav.userActivation.hasBeenActive = true;
  fire(env, 'touchend', true);
  ok(env.cwInstances.length === 1 && env.g.exitGuard.cw === env.cwInstances[0], `cw ${env.cwInstances.length}`);
  ok(env.g.exitGuard.on === true && env.g.exitGuard.trusted === true, 'on/trusted');
});
check('CW: navigator.userActivation 없는 환경에서는 만들지 않는다', () => {
  const env = loadGuard(true, { closewatcher: true });
  delete env.nav.userActivation;
  fire(env, 'click', true);
  ok(env.cwInstances.length === 0, `cw ${env.cwInstances.length}`);
});
check('CW: 첫 신뢰 입력에서 watcher 1개 생성 · 중복 입력은 미생성 · history.pushState 0', () => {
  const env = loadGuard(false, { closewatcher: true });
  env.nav.userActivation.hasBeenActive = true;
  fire(env, 'pointerdown', true);
  fire(env, 'touchend', true);
  fire(env, 'click', true);
  fire(env, 'keydown', true);
  ok(env.cwInstances.length === 1, `cw ${env.cwInstances.length}`);
  ok(env.g.exitGuard.cw === env.cwInstances[0], 'cw 참조');
  ok(env.g.exitGuard.on === true && env.g.exitGuard.trusted === true, 'on/trusted');
  ok(env.hist.pushCalls === 0 && env.hist.length === 1, `push ${env.hist.pushCalls} len ${env.hist.length}`);
  ok(env.hist.stack[env.hist.idx].state === null, 'history.state 없음');
  ok(env.g.exitGuardOwnsEscape() === true, 'Escape 는 CW 가 맡음');
});
check('CW: 1차 close → cw:null · cwActive false · armed true · 토스트 2초 · pushState 0', () => {
  const env = loadGuard(true, { closewatcher: true });
  fire(env, 'click', true);
  const cw0 = env.cwInstances[0];
  cw0.dispatchClose();
  ok(env.g.exitGuard.cw === null, 'cw null');
  ok(env.g.exitGuard.on === false && env.g.exitGuard.trusted === false, 'on/trusted false');
  ok(env.g.exitGuard.armed === true, 'armed true');
  ok(env.toasts.length === 1 && env.toasts[0].msg === '한 번 더 누르면 종료됩니다' && env.toasts[0].cls === 'db-exit' && env.toasts[0].ms === 2000, JSON.stringify(env.toasts[0]));
  ok(env.timers.length === 1 && env.timers[0].ms === 2000, '타이머 2000ms');
  ok(env.hist.pushCalls === 0 && env.hist.length === 1, `push ${env.hist.pushCalls} len ${env.hist.length}`);
  ok(env.g.exitGuardOwnsEscape() === false, 'close 후 Escape는 CW 소유 아님');
});
check('CW: armed 2초 동안은 다음 터치에도 watcher 미생성 · 2초 경과 후 다음 터치에서 자동 재생성', () => {
  const env = loadGuard(true, { closewatcher: true });
  fire(env, 'click', true);
  env.cwInstances[0].dispatchClose();
  ok(env.g.exitGuard.armed === true, 'armed');
  fire(env, 'click', true);
  fire(env, 'pointerdown', true);
  ok(env.cwInstances.length === 1 && env.g.exitGuard.cw === null, `2초 안 cw ${env.cwInstances.length}`);
  runTimer(env, 0);
  ok(env.g.exitGuard.armed === false, '2초 경과 armed false');
  fire(env, 'click', true);
  ok(env.cwInstances.length === 2 && env.g.exitGuard.cw === env.cwInstances[1], `재생성 cw ${env.cwInstances.length}`);
  ok(env.g.exitGuard.on === true && env.g.exitGuard.trusted === true && env.g.exitGuard.armed === false, '재생성 상태');
  ok(env.hist.pushCalls === 0, `push ${env.hist.pushCalls}`);
  /* 다시 close → 다시 토스트 */
  env.cwInstances[1].dispatchClose();
  ok(env.toasts.length === 2 && env.g.exitGuard.armed === true, `toasts ${env.toasts.length}`);
});
check('CW: armed 중 close 이벤트(방어 분기) → exitGuardDisarm만 하고 토스트 없음', () => {
  const env = loadGuard(true, { closewatcher: true });
  fire(env, 'click', true);
  env.g.exitGuard.armed = true;
  env.cwInstances[0].dispatchClose();
  ok(env.g.exitGuard.armed === false, 'armed 해제');
  ok(env.toasts.length === 0, `toasts ${env.toasts.length}`);
  ok(env.g.exitGuard.cw === null, 'cw null');
});
check('CW: 모달 열림에서 close → dismissModal · 토스트 없음 · 다음 터치에서 새 watcher 재생성', () => {
  const env = loadGuard(true, { closewatcher: true });
  fire(env, 'click', true);
  env.state.modal = { type: 'entry' };
  env.cwInstances[0].dispatchClose();
  ok(env.state.modal === null, '모달 닫힘');
  ok(env.toasts.length === 0, '토스트 없음');
  ok(env.g.exitGuard.armed === false && env.g.exitGuard.cw === null, 'armed/cw 해제');
  ok(env.timers.length === 0, '타이머 없음');
  fire(env, 'click', true);
  ok(env.cwInstances.length === 2 && env.g.exitGuard.cw === env.cwInstances[1], `재생성 cw ${env.cwInstances.length}`);
  ok(env.hist.pushCalls === 0, `push ${env.hist.pushCalls}`);
});
check('CW: exitGuardEnsure 는 활성화 없으면 미생성 · 활성화면 생성 + pushState/OnPop 0', () => {
  const env = loadGuard(false, { closewatcher: true });
  env.g.exitGuardEnsure();
  ok(env.cwInstances.length === 0, `cw ${env.cwInstances.length}`);
  env.nav.userActivation.hasBeenActive = true;
  env.g.exitGuardEnsure();
  ok(env.cwInstances.length === 1 && env.g.exitGuard.cw === env.cwInstances[0], `cw ${env.cwInstances.length}`);
  env.g.exitGuardEnsure();
  ok(env.cwInstances.length === 1, '중복 생성 없음');
  env.g.exitGuardPush(true);
  env.g.exitGuardOnPop();
  ok(env.hist.pushCalls === 0 && env.hist.length === 1, `push ${env.hist.pushCalls} len ${env.hist.length}`);
  ok(env.toasts.length === 0 && env.g.exitGuard.armed === false, 'popstate 무시');
});
check('CW: APK(네이티브)에서는 watcher 미생성', () => {
  const env = loadGuard(true, { closewatcher: true, native: true });
  fire(env, 'click', true);
  env.g.exitGuardEnsure();
  ok(env.cwInstances.length === 0 && env.g.exitGuard.cw === null, `cw ${env.cwInstances.length}`);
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
console.log(`✓ 뒤로가기 가드 정적·동작 검사 ${passed}건 통과 (v2.49.2)`);
