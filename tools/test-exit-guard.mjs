#!/usr/bin/env node
/**
 * 가계부 v2.48.1 — 뒤로가기 2번 종료 가드 정적 검사 + 인라인 스크립트 문법 검사
 *
 * 실행:  node tools/test-exit-guard.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
check('APP_VERSION 2.48.1', () => has(html, "var APP_VERSION = '2.48.1';"));
check("sw.js CACHE 'ledger-v2.48.1'", () => has(sw, "const CACHE = 'ledger-v2.48.1';"));
check('sw.js에 옛 캐시 이름 없음', () => notHas(sw, "const CACHE = 'ledger-v2.48';"));

/* ---- 공통 사양: 문구 · 가드 state · URL 유지 · 2초 · history.back ---- */
check('종료 토스트 문구', () => has(html, "var EXIT_GUARD_TOAST = '한 번 더 누르면 종료됩니다';"));
check('옛 토스트 문구 없음', () => notHas(html, '한 번 더 뒤로가기를 누르면 종료됩니다'));
check('가드 노출 2000ms', () => has(html, 'var EXIT_GUARD_MS = 2000;'));
check("가드 state { __dbExit: 1 } + 현재 URL 유지", () => has(html, "history.pushState({ __dbExit: 1 }, '', location.href);"));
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
  const at = html.indexOf('function exitGuardPush(){');
  has(html.slice(at, at + 200), 'if (isNativeApp()) return;');
  has(html, 'window.__ledgerExitGuard = function(){');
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
console.log(`✓ 뒤로가기 가드 정적 검사 ${passed}건 통과 (v2.48.1)`);
