#!/usr/bin/env node
/**
 * 가계부 웹 화면의 카드 알림 파서 테스트 (v2.41)
 *
 * `index.html` 의 카드 결제 알림 파서 구간을 그대로 읽어
 * Node 에서 평가한 뒤 검사한다. 화면 코드를 복사하지 않으므로 실제 배포되는 함수를 테스트한다.
 * 네이티브(CardAlertParser)와 같은 규칙인지도 이 테스트로 맞춘다.
 *
 * 실행:  node tools/test-card-parser.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const htmlPath = resolve(here, '../index.html');
const html = readFileSync(htmlPath, 'utf8');

const startAt = html.indexOf('var CARD_ALERT_APPS');
const endAt = html.indexOf('/* ==================== LOGIC END');
if (startAt < 0 || endAt < 0 || endAt < startAt) {
  console.error('index.html 에서 카드 알림 파서 구간을 찾지 못했습니다.');
  process.exit(2);
}
const code = html.slice(startAt, endAt);

const stubs = `
var DEFAULT_METHODS = ['현대카드','삼성카드','롯데카드','KB국민카드','신한카드','하나카드','삼성월렛'];
function methodList(data){ return (data && data.meta && data.meta.methods) || DEFAULT_METHODS.slice(); }
function defaultMeta(){ return { expenseCategories: [{key:'식비'},{key:'생활비'},{key:'기타'}] }; }
function pad2(n){ return String(n).padStart(2, '0'); }
function ymd(d){ return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function uid(){ return 'u' + Math.random().toString(16).slice(2); }
`;

const api = new Function(`${stubs}\n${code}\nreturn { parseCardNotification, planCardAlerts, cardAlertAmount, cardAlertMethod, cardAlertMerchant };`)();

let passed = 0;
const failures = [];
function check(name, fn) {
  try { fn(); passed++; } catch (e) { failures.push(`${name} — ${e.message}`); }
}
function eq(actual, expected, label) {
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${label || '값'} : 기대 ${b}, 실제 ${a}`);
}
function ok(v, label) { if (!v) throw new Error(`${label || '참'} 이 거짓`); }

const data = { meta: { methods: ['현대카드', '삼성카드', 'KB국민카드', '신한카드', '하나카드', '삼성월렛'], expenseCategories: [{ key: '식비' }, { key: '생활비' }, { key: '기타' }] }, entries: [] };
const parse = (app, title, body, receivedAt = '2026-12-18T05:20:00.000Z') =>
  api.parseCardNotification({ app_name: app, title, body, received_at: receivedAt }, data);

check('현대카드 기본 문구', () => {
  const p = parse('현대카드', '', '[현대카드] 12/02 15:20 스타벅스 강남점 12,500원 일시불 승인');
  ok(p.ok, p.reason); eq(p.amount, 12500); eq(p.method, '현대카드'); eq(p.merchant, '스타벅스 강남점');
});
check('삼성월렛 — ₩ 기호 금액', () => {
  const p = parse('삼성 월렛', '결제 완료', '₩19,800 결제 완료 과일가게');
  ok(p.ok, p.reason); eq(p.amount, 19800); eq(p.method, '삼성월렛');
  ok(p.merchant.indexOf('과일가게') >= 0, '가맹점: ' + p.merchant);
  ok(p.merchant.indexOf('₩') < 0, '금액 기호가 가맹점에 남음: ' + p.merchant);
});
check('삼성월렛 — 잔액 ₩ 는 건너뛴다', () => {
  const p = parse('삼성 월렛', '', '잔액 ₩1,000,000 · ₩19,800 결제 완료 과일가게');
  ok(p.ok, p.reason); eq(p.amount, 19800);
});
check('현대카드 — 일시불만 적힌 알림', () => {
  const p = parse('현대카드', '', '현대카드 08/07 09:02 현대백화점 32,000원 일시불');
  ok(p.ok, p.reason); eq(p.amount, 32000); eq(p.method, '현대카드');
  ok(p.merchant.indexOf('현대백화점') >= 0, p.merchant);
});
check('KB Pay·하나Pay·신한 SOL 앱 이름', () => {
  eq(api.cardAlertMethod('KB Pay 12/18 14:20 스타벅스 12,500원 승인', data), 'KB국민카드');
  eq(api.cardAlertMethod('하나Pay 12/18 14:20 스타벅스 12,500원 승인', data), '하나카드');
  eq(api.cardAlertMethod('신한 SOL 12/18 14:20 스타벅스 12,500원 승인', data), '신한카드');
  const p = parse('KB Pay', '', '12/18 14:20 스타벅스 12,500원 승인');
  ok(p.ok, p.reason); eq(p.method, 'KB국민카드');
});
check('이용내역 안내는 결제가 아니다', () => {
  const p = parse('신한카드', '', '신한카드 12월 이용내역 1,234,000원');
  ok(!p.ok); eq(p.kind, 'notice');
});
check('승인취소는 넣지 않는다', () => {
  const p = parse('현대카드', '', '현대카드 12/02 15:20 스타벅스 12,500원 승인취소');
  ok(!p.ok); eq(p.kind, 'cancel');
});
check('승인번호 숫자는 가맹점에 남지 않는다', () => {
  const p = parse('현대카드', '', '현대카드 12/02 15:20 스타벅스 12,500원 승인 승인번호 12345678');
  ok(p.ok, p.reason);
  ok(p.merchant.indexOf('12345678') < 0, p.merchant);
});
check('중복 — 같은 날짜·금액 3분 안', () => {
  const a = parse('현대카드', '', '현대카드 12/02 15:20 스타벅스 12,500원 승인', '2026-12-02T15:20:00+09:00');
  const b = parse('현대카드', '', '현대카드 12/02 15:22 스타벅스 12,500원 승인', '2026-12-02T15:22:00+09:00');
  const plan = api.planCardAlerts([a, b], data);
  eq(plan.add.length, 1); eq(plan.skipped.length, 1);
});

console.log(`카드 파서 웹 로직: ${passed}/${passed + failures.length} 통과`);
if (failures.length) {
  for (const f of failures) console.error('  FAIL ' + f);
  process.exit(1);
}
