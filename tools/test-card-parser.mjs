#!/usr/bin/env node
/**
 * 가계부 웹 화면의 카드 알림 파서 테스트 (v2.46 · v2.48)
 *
 * `index.html` 의 카드 결제 알림 파서 구간과 결산 주기·정기 결제 계산 구간을 그대로 읽어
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
const cardCode = html.slice(startAt, endAt);

/* v2.46 — planCardAlerts 가 결산 주기(cycleKeyForDate)·정기 결제(recurringInCycle)를 보므로
   pad2 부터 data shape(normalizeData 포함)까지의 실제 계산 구간도 함께 읽는다. */
const helperStart = html.indexOf('function pad2(n)');
const helperEnd = html.indexOf('/* ---------- 주식');
if (helperStart < 0 || helperEnd < 0 || helperEnd < helperStart) {
  console.error('index.html 에서 결산 주기 계산 구간을 찾지 못했습니다.');
  process.exit(2);
}
const helperCode = html.slice(helperStart, helperEnd);

/* 계산 구간이 쓰는 전역 상수만 채운다 (함수 정의는 index.html 것을 그대로 쓴다). */
const stubs = `
var window = {};
var DEFAULT_EXPENSE_CATS = [
  { key:'생활비', icon:'🏠', color:'#3b82f6' },
  { key:'식비/카페', icon:'🍚', color:'#f59e0b' },
  { key:'구독', icon:'🔁', color:'#6366f1' },
  { key:'기타', icon:'📦', color:'#94a3b8' }
];
var DEFAULT_INCOME_CATS = [{ key:'급여', icon:'💼', color:'#0f9d76' }];
var DEFAULT_METHODS = ['현대카드','삼성카드','롯데카드','KB국민카드','계좌이체','자동이체','네이버페이','현금'];
var DEFAULT_ACCOUNTS = [];
var WEEKDAYS = ['일','월','화','수','목','금','토'];
var CYCLE_START_DAY = 15;
var CYCLE_START_DAY_DEFAULT = 15;
`;

const api = new Function(`${stubs}\n${helperCode}\n${cardCode}\nreturn { parseCardNotification, planCardAlerts, cardAlertEntry, cardAlertRecurringMatch, cardAlertSkipCheck, cardAlertSkipSummary, cardAlertAmount, cardAlertMethod, cardAlertMerchant, normalizeData, isCardSettlementCategory, isCardSettlementEntry, cardMetaOf, cardWithdrawMode, setCardWithdrawMode, setCardMeta, cardSettleAccount, entryAccountId, cardSettlementEntries, cardBillingReport, cardChargesByAccount, cardSettledByAccount, cardWithdrawalList, cardAmountsInRange, computeCycle, weeksOfCycle, weekStats, weekSpend, methodBreakdown, dayTotals, monthTotals, accountBalance, accountFlows };`)();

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
  eq(plan.skipped[0].skipReason, 'duplicate');
});

/* ================= v2.46 — 구독·고정지출 중복 건너뛰기 ================= */
const baseMeta = () => ({ methods: ['현대카드', '삼성카드', 'KB국민카드', '신한카드', '하나카드', '삼성월렛'], expenseCategories: [{ key: '식비' }, { key: '생활비' }, { key: '구독' }, { key: '기타' }], cycleStartDay: 15, startCycle: '' });
const mkData = (extra = {}) => Object.assign({
  meta: baseMeta(), entries: [], fixed: [], subs: [], installments: [], accounts: [], adjusts: [], stocks: []
}, extra);
const parseWith = (d, body, receivedAt = '2026-12-18T05:20:00.000Z') =>
  api.parseCardNotification({ app_name: '현대카드', title: '', body, received_at: receivedAt }, d);

check('구독 일치 — 같은 결산 주기·같은 금액·이름이 겹치면 건너뛴다', () => {
  const d = mkData({ subs: [{ id: 's1', name: '넷플릭스', amount: 17000, day: 18, method: '현대카드', active: true }] });
  const p = parseWith(d, '[현대카드] 12/18 14:20 넷플릭스 17,000원 일시불 승인');
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 0, '추가 건수');
  eq(plan.skipped.length, 1, '건너뜀 건수');
  eq(plan.skipped[0].skipReason, 'recurring', '건너뜀 사유');
  eq(plan.skipped[0].matchedName, '넷플릭스', '겹친 항목');
  eq(plan.skipped[0].recurringKind, 'sub', '종류');
});
check('고정지출 일치 — 통신비 항목 이름이 가맹점에 들어 있으면 건너뛴다', () => {
  const d = mkData({ fixed: [{ id: 'f1', name: '통신비', amount: 55000, day: 18, method: '현대카드', active: true }] });
  const p = parseWith(d, '[현대카드] 12/18 10:00 KT 통신비 55,000원 일시불 승인');
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 0, '추가 건수');
  eq(plan.skipped.length, 1, '건너뜀 건수');
  eq(plan.skipped[0].skipReason, 'recurring');
  eq(plan.skipped[0].matchedName, '통신비');
  eq(plan.skipped[0].recurringKind, 'fixed', '종류');
});
check('영문 별칭 — 항목 이름 넷플릭스 ↔ 가맹점 NETFLIX.COM', () => {
  const d = mkData({ subs: [{ id: 's1', name: '넷플릭스', amount: 17000, day: 18, method: '현대카드', active: true }] });
  const p = parseWith(d, '[현대카드] 12/18 14:20 NETFLIX.COM 17,000원 일시불 승인');
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 0, '추가 건수');
  eq(plan.skipped[0].skipReason, 'recurring');
  eq(plan.skipped[0].matchedName, '넷플릭스');
});
check('영문 별칭 — 항목 이름 YouTube Premium ↔ 가맹점 Google YouTube', () => {
  const d = mkData({ subs: [{ id: 's2', name: 'YouTube Premium', amount: 14900, day: 18, method: '현대카드', active: true }] });
  const p = parseWith(d, '[현대카드] 12/18 09:00 Google YouTube 14,900원 일시불 승인');
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 0, '추가 건수');
  eq(plan.skipped[0].skipReason, 'recurring');
});
check('사용자 지정 matchKeywords — 쉼표로 여러 개, 가맹점 이름이 달라도 건너뛴다', () => {
  const d = mkData({ subs: [{ id: 's3', name: '음악 구독', amount: 10900, day: 18, method: '현대카드', active: true, matchKeywords: 'melon, genie' }] });
  const p = parseWith(d, '[현대카드] 12/18 09:00 MELON.COM 10,900원 일시불 승인');
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 0, '추가 건수');
  eq(plan.skipped[0].skipReason, 'recurring');
  eq(plan.skipped[0].matchedName, '음악 구독');
});
check('비활성 항목(active === false)은 건너뛰지 않는다', () => {
  const d = mkData({ subs: [{ id: 's1', name: '넷플릭스', amount: 17000, day: 18, method: '현대카드', active: false }] });
  const p = parseWith(d, '[현대카드] 12/18 14:20 넷플릭스 17,000원 일시불 승인');
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 1, '추가 건수');
  eq(plan.skipped.length, 0, '건너뜀 건수');
});
check('금액이 다르면 건너뛰지 않는다', () => {
  const d = mkData({ subs: [{ id: 's1', name: '넷플릭스', amount: 17000, day: 18, method: '현대카드', active: true }] });
  const p = parseWith(d, '[현대카드] 12/18 14:20 넷플릭스 12,500원 일시불 승인');
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 1, '추가 건수');
  eq(plan.skipped.length, 0, '건너뜀 건수');
});
check('가계부 시작 주기보다 앞선 결산 주기의 알림은 건너뛰지 않는다', () => {
  const d = mkData({ meta: Object.assign(baseMeta(), { startCycle: '2027-01' }), subs: [{ id: 's1', name: '넷플릭스', amount: 17000, day: 18, method: '현대카드', active: true }] });
  const p = parseWith(d, '[현대카드] 12/18 14:20 넷플릭스 17,000원 일시불 승인');
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 1, '추가 건수');
  eq(plan.skipped.length, 0, '건너뜀 건수');
});
check('건너뜀 사유 조회(cardAlertSkipCheck)와 토스트 요약(cardAlertSkipSummary)', () => {
  const d = mkData({ subs: [{ id: 's1', name: '넷플릭스', amount: 17000, day: 18, method: '현대카드', active: true }] });
  const p = parseWith(d, '[현대카드] 12/18 14:20 NETFLIX.COM 17,000원 일시불 승인');
  const skip = api.cardAlertSkipCheck(p, d);
  ok(skip, '건너뜀 정보');
  eq(skip.skipReason, 'recurring');
  eq(skip.matchedName, '넷플릭스');
  eq(skip.recurringLabel, '구독');
  const text = api.cardAlertSkipSummary([skip]);
  ok(text.indexOf('구독·고정지출 중복으로 건너뜀') >= 0, text);
  ok(text.indexOf('넷플릭스') >= 0, text);
});
check('normalizeData — matchKeywords 를 보존하고 빈 값은 키를 만들지 않는다', () => {
  const d = api.normalizeData({
    meta: {}, entries: [],
    subs: [{ name: '음악 구독', amount: 10900, matchKeywords: ' melon, genie ' }, { name: '기본', amount: 1000 }],
    fixed: [{ name: '보험료', amount: 30000, matchKeywords: '삼성생명' }]
  });
  eq(d.subs[0].matchKeywords, 'melon, genie');
  ok(!('matchKeywords' in d.subs[1]), '빈 값은 생략');
  eq(d.fixed[0].matchKeywords, '삼성생명');
});
/* ================= v2.48 — 카드 알림 구독·고정지출 중복 방지 강화 ================= */
check('원문(title)에만 구독명이 있어도 건너뛴다', () => {
  const d = mkData({ subs: [{ id: 's1', name: '넷플릭스', amount: 17000, day: 18, method: '현대카드', active: true }] });
  const p = api.parseCardNotification({ app_name: '현대카드', title: '[넷플릭스]', body: '12/18 14:20 17,000원 일시불 승인', received_at: '2026-12-18T05:20:00.000Z' }, d);
  ok(p.ok, p.reason); eq(p.amount, 17000);
  ok(p.merchant.indexOf('넷플릭스') < 0, '가맹점에서 빠져야 하는데: ' + p.merchant);
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 0, '추가 건수');
  eq(plan.skipped[0].skipReason, 'recurring');
  eq(plan.skipped[0].matchedName, '넷플릭스');
  eq(plan.skipped[0].matchedBy, 'name', '매칭 방식');
});
check('원문(body)에만 구독명이 있어도 건너뛴다', () => {
  const d = mkData({ subs: [{ id: 's1', name: '넷플릭스', amount: 17000, day: 18, method: '현대카드', active: true }] });
  const p = parseWith(d, '[현대카드] 12/18 14:20 결제 17,000원 (넷플릭스)');
  ok(p.ok, p.reason);
  ok(p.merchant.indexOf('넷플릭스') < 0, '가맹점에서 빠져야 하는데: ' + p.merchant);
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 0, '추가 건수');
  eq(plan.skipped[0].skipReason, 'recurring');
  eq(plan.skipped[0].matchedBy, 'name', '매칭 방식');
});
check('실제 사례 — 김진현 님 현대 네이버 주식회사카카오 990원(현대카드, 12/26) ↔ 톡서랍 990원 현대카드 26일 → 건너뜀', () => {
  const d = mkData({ subs: [{ id: 's-talk', name: '톡서랍', amount: 990, day: 26, method: '현대카드', active: true }] });
  const p = api.parseCardNotification({ app_name: '현대카드', title: '', body: '김진현 님 현대 네이버 주식회사카카오 12/26 09:12 990원 일시불 승인', received_at: '2026-12-26T00:12:00.000Z' }, d);
  ok(p.ok, p.reason); eq(p.amount, 990); eq(p.method, '현대카드'); eq(p.date, '2026-12-26');
  eq(p.merchant, '주식회사카카오', '가맹점 접두어 정리');
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 0, '추가 건수');
  eq(plan.skipped.length, 1, '건너뜀 건수');
  eq(plan.skipped[0].skipReason, 'recurring');
  eq(plan.skipped[0].matchedName, '톡서랍');
  eq(plan.skipped[0].recurringKind, 'sub');
  eq(plan.skipped[0].matchedBy, 'method_day', '매칭 방식');
});
check('보조 매칭 — 결제일 ±1일(26일 알림 vs 27일 항목)도 건너뛴다', () => {
  const d = mkData({ subs: [{ id: 's1', name: '톡서랍', amount: 990, day: 27, method: '현대카드', active: true }] });
  const p = api.parseCardNotification({ app_name: '현대카드', title: '', body: '김진현 님 현대 네이버 주식회사카카오 12/26 09:12 990원 일시불 승인', received_at: '2026-12-26T00:12:00.000Z' }, d);
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 0, '추가 건수');
  eq(plan.skipped[0].skipReason, 'recurring');
  eq(plan.skipped[0].matchedBy, 'method_day');
});
check('보조 매칭 — 결제일이 2일 이상 차이 나고 이름도 다르면 건너뛰지 않는다', () => {
  const d = mkData({ subs: [{ id: 's1', name: '톡서랍', amount: 990, day: 28, method: '현대카드', active: true }] });
  const p = api.parseCardNotification({ app_name: '현대카드', title: '', body: '김진현 님 현대 네이버 주식회사카카오 12/26 09:12 990원 일시불 승인', received_at: '2026-12-26T00:12:00.000Z' }, d);
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 1, '추가 건수');
  eq(plan.skipped.length, 0, '건너뜀 건수');
});
check('보조 매칭 — 결제수단이 다르면 건너뛰지 않는다', () => {
  const d = mkData({ subs: [{ id: 's1', name: '톡서랍', amount: 990, day: 26, method: '삼성카드', active: true }] });
  const p = api.parseCardNotification({ app_name: '현대카드', title: '', body: '김진현 님 현대 네이버 주식회사카카오 12/26 09:12 990원 일시불 승인', received_at: '2026-12-26T00:12:00.000Z' }, d);
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 1, '추가 건수');
  eq(plan.skipped.length, 0, '건너뜀 건수');
});
check('보조 매칭 — 월 경계(12/31 항목 vs 1/1 알림)도 ±1일로 건너뛴다', () => {
  const d = mkData({ meta: Object.assign(baseMeta(), { startCycle: '2026-01' }), subs: [{ id: 's1', name: '톡서랍', amount: 990, day: 31, method: '현대카드', active: true }] });
  const p = api.parseCardNotification({ app_name: '현대카드', title: '', body: '김진현 님 현대 네이버 주식회사카카오 1/1 00:10 990원 일시불 승인', received_at: '2026-12-31T15:10:00.000Z' }, d);
  ok(p.ok, p.reason); eq(p.date, '2027-01-01');
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 0, '추가 건수');
  eq(plan.skipped[0].skipReason, 'recurring');
  eq(plan.skipped[0].matchedBy, 'method_day');
});
check('보조 매칭 — 말일 보정(31일 항목 vs 2월 28일 알림)도 건너뛴다', () => {
  const d = mkData({ meta: Object.assign(baseMeta(), { startCycle: '2026-01' }), subs: [{ id: 's1', name: '톡서랍', amount: 990, day: 31, method: '현대카드', active: true }] });
  const p = api.parseCardNotification({ app_name: '현대카드', title: '', body: '김진현 님 현대 네이버 주식회사카카오 2/28 09:00 990원 일시불 승인', received_at: '2027-02-28T00:00:00.000Z' }, d);
  ok(p.ok, p.reason); eq(p.date, '2027-02-28');
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 0, '추가 건수');
  eq(plan.skipped[0].skipReason, 'recurring');
  eq(plan.skipped[0].matchedBy, 'method_day');
});
check('보조 매칭 — 포괄 결제수단(기타·자동이체)은 2순위로 건너뛰지 않는다', () => {
  const d = mkData({ meta: Object.assign(baseMeta(), { methods: baseMeta().methods.concat(['자동이체']) }), subs: [
    { id: 's1', name: '정기요금', amount: 990, day: 26, method: '자동이체', active: true },
    { id: 's2', name: '기타요금', amount: 990, day: 26, method: '기타', active: true }
  ] });
  const p1 = api.parseCardNotification({ app_name: '알림', title: '', body: '김진현 님 현대 네이버 주식회사카카오 12/26 09:12 990원 일시불 승인', received_at: '2026-12-26T00:12:00.000Z' }, d);
  ok(p1.ok, p1.reason); eq(p1.method, '');
  const plan1 = api.planCardAlerts([p1], d);
  eq(plan1.add.length, 1, '기타 결제수단 추가 건수');
  eq(plan1.skipped.length, 0, '기타 결제수단 건너뜀 건수');
  const p2 = api.parseCardNotification({ app_name: '은행', title: '', body: '자동이체 김진현 님 현대 네이버 주식회사카카오 12/26 09:12 990원 출금', received_at: '2026-12-26T00:12:00.000Z' }, d);
  ok(p2.ok, p2.reason); eq(p2.method, '자동이체');
  const plan2 = api.planCardAlerts([p2], d);
  eq(plan2.add.length, 1, '자동이체 추가 건수');
  eq(plan2.skipped.length, 0, '자동이체 건너뜀 건수');
});
check('톡서랍 별칭 — 카카오톡서랍 가맹점도 이름으로 건너뛴다', () => {
  const d = mkData({ subs: [{ id: 's1', name: '톡서랍', amount: 990, day: 20, method: '현대카드', active: true }] });
  const p = parseWith(d, '[현대카드] 12/20 10:00 카카오톡서랍 990원 일시불 승인');
  ok(p.ok, p.reason);
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 0, '추가 건수');
  eq(plan.skipped[0].skipReason, 'recurring');
  eq(plan.skipped[0].matchedBy, 'name');
  eq(plan.skipped[0].matchedName, '톡서랍');
});
check('가맹점 접두어 정리 — 이름·카드사·간편결제 토큰을 떼고 일반 가맹점은 지킨다', () => {
  eq(api.cardAlertMerchant('[현대카드] 12/26 09:12 김진현 님 현대 네이버 주식회사카카오 990원 일시불 승인', '현대카드', '현대카드'), '주식회사카카오');
  eq(api.cardAlertMerchant('김진현 님 현대 네이버 주식회사카카오 990원 일시불 승인', '현대카드', '현대카드'), '주식회사카카오');
  eq(api.cardAlertMerchant('현대카드 08/07 09:02 현대백화점 32,000원 일시불', '현대카드', '현대카드'), '현대백화점');
  eq(api.cardAlertMerchant('현대카드 12/02 15:20 네이버웹툰 5,000원 승인', '현대카드', '현대카드'), '네이버웹툰');
  eq(api.cardAlertMerchant('삼성카드 12/02 15:20 스타벅스 강남점 12,500원 승인', '삼성카드', '삼성카드'), '스타벅스 강남점');
  eq(api.cardAlertMerchant('신한카드 12/02 15:20 네이버페이 스타벅스 12,000원 승인', '신한카드', '신한카드'), '스타벅스');
});

/* ================= v2.49 — 카드별 대금 출금 방식 · 카드결제출금 · 카드대금 출금 알림 ================= */
const cardData = (extra = {}) => {
  const data = {
    meta: {
      methods: ['현대카드', '삼성카드', 'KB국민카드', '계좌이체', '현금'],
      expenseCategories: [{ key: '식비/카페' }, { key: '생활비' }, { key: '카드결제출금' }, { key: '기타' }],
      cycleStartDay: 15, startCycle: '2026-11',
      cards: {
        '현대카드': { type: 'credit', account: 'acc-main', withdrawMode: 'manual' },
        '삼성카드': { type: 'credit', account: 'acc-main' }
      },
      cardBilling: {
        '현대카드': { start: 1, payDay: 15 },
        '삼성카드': { start: 1, payDay: 15 },
        'KB국민카드': { start: 1, payDay: 15 }
      }
    },
    accounts: [{ id: 'acc-main', name: '주거래 계좌', opening: 1000000 }],
    entries: [
      { id: 'e1', date: '2026-11-20', type: 'expense', category: '식비/카페', method: '현대카드', account: '', amount: 500000, memo: '현대 사용' },
      { id: 'e2', date: '2026-11-21', type: 'expense', category: '생활비', method: '삼성카드', account: '', amount: 300000, memo: '삼성 사용' }
    ],
    fixed: [], subs: [], installments: [], adjusts: [], stocks: []
  };
  Object.keys(extra).forEach(k => { data[k] = extra[k]; });
  return data;
};
const TODAY49 = new Date(2026, 11, 28);   /* 2026-12-28 */

check('v2.49 isCardSettlementCategory — 카드결제출금·카드결재출금·카드대금·카드청구·카드값 모두 인식', () => {
  ['카드결제출금', '카드결재출금', '카드 대금', '카드대금', '카드청구', '카드 청구금액', '카드값', '카드결제대금', '카드결제'].forEach(k => {
    ok(api.isCardSettlementCategory(null, k), k);
  });
  ['식비/카페', '생활비', '구독', '카드', '카드사용', ''].forEach(k => {
    ok(!api.isCardSettlementCategory(null, k), '아니어야 함: ' + k);
  });
});

check('v2.49 카드별 출금 방식 — 저장값이 없으면 auto, manual 로 저장·전환·유지', () => {
  const d = cardData();
  eq(api.cardWithdrawMode(d, '삼성카드'), 'auto');
  eq(api.cardWithdrawMode(d, '현대카드'), 'manual');
  api.setCardWithdrawMode(d, '삼성카드', 'manual');
  eq(api.cardWithdrawMode(d, '삼성카드'), 'manual');
  eq(d.meta.cards['삼성카드'].withdrawMode, 'manual');
  eq(api.cardSettleAccount(d, '삼성카드'), 'acc-main');
  api.setCardWithdrawMode(d, '삼성카드', 'auto');
  eq(api.cardWithdrawMode(d, '삼성카드'), 'auto');
  ok(!Object.prototype.hasOwnProperty.call(d.meta.cards['삼성카드'], 'withdrawMode'), 'auto 는 키를 지운다');
  /* 카드 유형·계좌를 다시 저장해도 manual 설정이 유지된다 */
  api.setCardWithdrawMode(d, '삼성카드', 'manual');
  api.setCardMeta(d, '삼성카드', 'credit', 'acc-main');
  eq(api.cardWithdrawMode(d, '삼성카드'), 'manual');
  /* 결제계좌 없는 신용카드도 manual 설정을 남긴다 */
  api.setCardWithdrawMode(d, 'KB국민카드', 'manual');
  eq(api.cardWithdrawMode(d, 'KB국민카드'), 'manual');
  eq(api.cardSettleAccount(d, 'KB국민카드'), '');
  /* 체크카드는 쓸 때 바로 출금이라 설정하지 않는다 */
  api.setCardMeta(d, '삼성카드', 'debit', 'acc-main');
  api.setCardWithdrawMode(d, '삼성카드', 'manual');
  eq(api.cardWithdrawMode(d, '삼성카드'), 'auto');
});

check('v2.49 normalizeData — withdrawMode 보존 + 카드결제출금 분류 자동 보충', () => {
  const n = api.normalizeData({
    meta: { methods: ['현대카드'], expenseCategories: [{ key: '식비/카페' }], cards: { '현대카드': { type: 'credit', account: 'acc-main', withdrawMode: 'manual' } } },
    accounts: [{ id: 'acc-main', name: '주거래', opening: 0 }], entries: []
  });
  eq(n.meta.cards['현대카드'].withdrawMode, 'manual');
  eq(n.meta.cards['현대카드'].account, 'acc-main');
  ok(n.meta.expenseCategories.some(c => c.key === '카드결제출금'), '카드결제출금 분류 추가');
  const n2 = api.normalizeData({ meta: { expenseCategories: [{ key: '카드대금' }] }, entries: [] });
  eq(n2.meta.expenseCategories.filter(c => api.isCardSettlementCategory(null, c.key)).length, 1);
  const n3 = api.normalizeData({ meta: { cards: { '현대카드': { type: 'credit', account: 'acc-main' } } }, entries: [] });
  eq(api.cardWithdrawMode(n3, '현대카드'), 'auto');
});

check('v2.49 manual 카드는 결제일이 지나도 자동 차감에서 빠진다(자동 카드만 차감)', () => {
  const d = cardData();
  const ws = api.cardWithdrawalList(d, TODAY49);
  eq(ws.length, 1, '자동 출금 카드 수');
  eq(ws[0].method, '삼성카드');
  eq(ws[0].amount, 300000);
  eq(api.accountBalance(d.accounts[0], d, TODAY49), 700000);   /* 1,000,000 - 삼성 자동 300,000 */
});

check('v2.49 카드결제출금 내역 — 실제 금액만 결제계좌에서 차감(출금계좌 비면 카드 결제계좌로 자동 연결)', () => {
  const d = cardData();
  d.entries.push({ id: 's1', date: '2026-12-14', type: 'expense', category: '카드결제출금', method: '현대카드', account: '', amount: 510000, memo: '카드대금' });
  eq(api.entryAccountId(d, d.entries[2]), 'acc-main');
  eq(api.accountBalance(d.accounts[0], d, TODAY49), 190000);   /* 1,000,000 - 삼성 300,000 - 현대 실제 510,000 */
  eq(api.cardWithdrawalList(d, TODAY49).length, 1);            /* 현대는 여전히 자동 출금 목록에 없다 */
});

check('v2.49 auto 카드에 실제 카드결제출금이 들어오면 자동 차감을 멈춘다(이중 차감 0)', () => {
  const d = cardData();
  api.setCardWithdrawMode(d, '현대카드', 'auto');
  d.entries.push({ id: 's1', date: '2026-12-15', type: 'expense', category: '카드결제출금', method: '현대카드', account: 'acc-main', amount: 510000, memo: '카드대금' });
  const ws = api.cardWithdrawalList(d, TODAY49);
  eq(ws.length, 1); eq(ws[0].method, '삼성카드');
  eq(api.accountBalance(d.accounts[0], d, TODAY49), 190000);   /* 실제 현대 510,000 + 자동 삼성 300,000 만 차감 */
});

check('v2.49 cardBillingReport — 계산 청구액 vs 실제 출금 기록(차이) · 예정·출금 완료 전환', () => {
  const d = cardData();
  let rep = api.cardBillingReport(d, '2026-11', TODAY49);
  let row = rep.rows.find(r => r.method === '현대카드');
  eq(row.withdrawMode, 'manual'); eq(row.total, 500000); eq(row.due, true); eq(row.settled, false);
  eq(rep.dueTotal, 300000);          /* 삼성 auto 자동 출금 */
  eq(rep.manualPendingTotal, 500000);
  let charges = api.cardChargesByAccount(d, '2026-11', TODAY49);
  eq(charges['acc-main'].total, 500000);   /* manual 은 결제일 지나도 예정(참고)으로 남는다 */
  eq(charges['acc-main'].cards[0].method, '현대카드');
  eq(charges['acc-main'].cards[0].withdrawMode, 'manual');
  eq(charges['acc-main'].cards[0].due, true);
  /* 실제 기록이 들어오면 출금 완료(실제) + 예정에서 빠진다 */
  d.entries.push({ id: 's1', date: '2026-12-15', type: 'expense', category: '카드결제출금', method: '현대카드', account: '', amount: 510000, memo: '카드대금' });
  rep = api.cardBillingReport(d, '2026-11', TODAY49);
  row = rep.rows.find(r => r.method === '현대카드');
  eq(row.settled, true); eq(row.settledAmount, 510000); eq(row.settledDiff, 10000); eq(row.settledCount, 1);
  eq(rep.settledTotal, 510000);
  charges = api.cardChargesByAccount(d, '2026-11', TODAY49);
  ok(!charges['acc-main'], '실제 기록이 있으면 예정에서 뺀다');
  const settled = api.cardSettledByAccount(d, '2026-11', TODAY49);
  eq(settled['acc-main'].total, 510000);
  eq(settled['acc-main'].cards[0].diff, 10000);
  eq(settled['acc-main'].cards[0].computed, 500000);
});

check('v2.49 cardChargesByAccount — manual 카드는 결제일 도래 후에도 예정(참고)으로 보인다', () => {
  const d = cardData();
  /* 자동 카드(삼성)는 결제일 도래(due)로 이미 출금 완료 → 예정에서 빠진다. manual 현대만 남는다 */
  const charges = api.cardChargesByAccount(d, '2026-11', TODAY49);
  eq(Object.keys(charges).length, 1);
  eq(charges['acc-main'].total, 500000);
  /* 아직 결제일이 오지 않은 다음 결산(2026-12)에서는 둘 다 예정 */
  const d2 = cardData();
  d2.entries.push({ id: 'e3', date: '2026-12-20', type: 'expense', category: '식비/카페', method: '현대카드', account: '', amount: 100000, memo: '현대 12월' });
  d2.entries.push({ id: 'e4', date: '2026-12-21', type: 'expense', category: '생활비', method: '삼성카드', account: '', amount: 200000, memo: '삼성 12월' });
  const c2 = api.cardChargesByAccount(d2, '2026-12', TODAY49);
  eq(c2['acc-main'].total, 300000);
});

check('v2.49 카드결제출금은 소비 합계·분류·주별·달력·카드 사용분에 이중으로 더하지 않는다', () => {
  const d = cardData();
  d.entries.push({ id: 's1', date: '2026-12-14', type: 'expense', category: '카드결제출금', method: '현대카드', account: 'acc-main', amount: 510000, memo: '카드대금' });
  const c = api.computeCycle('2026-11', d, TODAY49);
  eq(c.variable, 800000);
  eq(c.totalExpense, 800000);
  ok(!c.byCategory.some(x => x.key === '카드결제출금'), '분류별 합계에 카드결제출금 없음');
  eq(c.expenseEntries.length, 2);
  const rep = api.cardBillingReport(d, '2026-11', TODAY49);
  eq(rep.rows.find(r => r.method === '현대카드').total, 500000);   /* 카드 사용분 계산에도 더하지 않는다 */
  const mb = api.methodBreakdown(d, '2026-11', TODAY49);
  eq(mb.find(x => x.method === '현대카드').total, 500000);
  const weeks = api.weeksOfCycle('2026-11').map(w => api.weekStats(w, d, '2026-11', TODAY49));
  eq(weeks.reduce((s, w) => s + w.variable, 0), 800000);
  eq(weeks.reduce((s, w) => s + api.weekSpend(w, d, 'pure').total, 0), 800000);
  const dt = api.dayTotals(d.entries);
  eq(dt['2026-12-14'].expense, 0);
  eq(dt['2026-12-14'].cardpay, 510000);
  eq(api.monthTotals(d.entries).expense, 800000);
});

check('v2.49 카드대금 출금 알림 — manual 카드는 카드결제출금 내역으로 기록(결제계좌 자동 연결)', () => {
  const d = cardData();
  const p = api.parseCardNotification({ app_name: '현대카드', title: '', body: '현대카드 결제대금 540,000원 출금', received_at: '2026-12-15T00:00:00.000Z' }, d);
  ok(p.ok, p.reason);
  eq(p.cardBill, true); eq(p.billMode, 'manual');
  eq(p.category, '카드결제출금'); eq(p.method, '현대카드'); eq(p.amount, 540000);
  eq(p.date, '2026-12-15'); eq(p.merchant, '카드대금'); eq(p.installmentMonths, 0);
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 1);
  eq(plan.skipped.length, 0);
  eq(plan.add[0].category, '카드결제출금');
  eq(plan.add[0].account, 'acc-main');
  eq(plan.add[0].memo, '카드대금');
  eq(plan.add[0].method, '현대카드');
  eq(plan.add[0].instMonths, 0);
});

check('v2.49 카드대금 출금 알림 — auto 카드는 skipped(card_bill_auto) 로 이중 차감 차단', () => {
  const d = cardData();
  api.setCardWithdrawMode(d, '현대카드', 'auto');
  const p = api.parseCardNotification({ app_name: '현대카드', title: '', body: '현대카드 결제대금 540,000원 출금', received_at: '2026-12-15T00:00:00.000Z' }, d);
  ok(p.ok, p.reason);
  eq(p.cardBill, true); eq(p.billMode, 'auto');
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 0);
  eq(plan.skipped.length, 1);
  eq(plan.skipped[0].skipReason, 'card_bill_auto');
  eq(api.cardAlertSkipCheck(p, d).skipReason, 'card_bill_auto');
  ok(api.cardAlertSkipSummary(plan.skipped).indexOf('카드 대금 자동 출금으로 건너뜀') >= 0, '건너뜀 요약');
});

check('v2.49 KB국민카드 카드대금 자동출금 알림 — manual 카드로 인식', () => {
  const d = cardData();
  d.meta.cards['KB국민카드'] = { type: 'credit', account: 'acc-main', withdrawMode: 'manual' };
  const p = api.parseCardNotification({ app_name: 'KB국민카드', title: '', body: 'KB국민카드 카드대금 320,000원 자동출금', received_at: '2026-12-15T00:00:00.000Z' }, d);
  ok(p.ok, p.reason);
  eq(p.cardBill, true); eq(p.amount, 320000); eq(p.method, 'KB국민카드');
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 1);
  eq(plan.add[0].account, 'acc-main');
  eq(plan.add[0].category, '카드결제출금');
});

check('v2.49 청구금액 출금 알림도 카드대금으로 잡고, 청구 예정 안내는 notice 로 남긴다', () => {
  const d = cardData();
  const p = api.parseCardNotification({ app_name: '현대카드', title: '', body: '현대카드 12월 청구금액 540,000원 출금', received_at: '2026-12-15T00:00:00.000Z' }, d);
  ok(p.ok, p.reason); eq(p.cardBill, true); eq(p.amount, 540000);
  const n = api.parseCardNotification({ app_name: '현대카드', title: '', body: '현대카드 12월 청구 예정 금액 540,000원 안내', received_at: '2026-12-15T00:00:00.000Z' }, d);
  ok(!n.ok); eq(n.kind, 'notice');
});

check('v2.49 카드대금이 아닌 일반 소비 알림은 그대로 expense 로 남는다', () => {
  const d = cardData();
  const p = parseWith(d, '[현대카드] 12/02 15:20 스타벅스 강남점 12,500원 일시불 승인');
  ok(p.ok, p.reason);
  ok(!p.cardBill, '일반 소비는 cardBill 아님');
  eq(p.category, '식비/카페');
  const plan = api.planCardAlerts([p], d);
  eq(plan.add.length, 1); eq(plan.add[0].category, '식비/카페'); eq(plan.add[0].account, '');
});

console.log(`카드 파서 웹 로직: ${passed}/${passed + failures.length} 통과`);
if (failures.length) {
  for (const f of failures) console.error('  FAIL ' + f);
  process.exit(1);
}
