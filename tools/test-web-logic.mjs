#!/usr/bin/env node
/**
 * 가계부 웹 화면의 순수 로직 테스트 (v2.41)
 *
 * `index.html` 의 `@test-pure:start ~ @test-pure:end` 구간을 그대로 읽어
 * 이 파일 안에서 평가한 뒤 검사한다. 화면 코드를 복사해 두지 않으므로 실제 배포되는 함수를 그대로 테스트한다.
 *
 * 실행:  node tools/test-web-logic.mjs      (노드 18+; 저장소에는 노드를 넣지 않는다)
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const htmlPath = resolve(here, '../index.html');
const html = readFileSync(htmlPath, 'utf8');

const START = '/* ===== @test-pure:start';
const END = '/* ===== @test-pure:end';
const startAt = html.indexOf(START);
const endAt = html.indexOf(END);
if (startAt < 0 || endAt < 0 || endAt < startAt) {
  console.error('index.html 에서 @test-pure 구간을 찾지 못했습니다.');
  process.exit(2);
}
const code = html.slice(startAt, endAt);

const exported = ['budgetPlan', 'cleanCategoryBudgets', 'categoryBudgetSum', 'effectiveBudget',
  'cyclePhase', 'budgetSummary', 'categoryBudgetRows',
  'searchTokens', 'entrySearchText', 'entryMatchesTokens',
  'filterEntriesBySearch', 'csvText', 'csvNumber', 'csvJoin', 'ledgerCsvHeader',
  'ledgerCsvRow', 'ledgerCsv', 'compactDate', 'manWonShort', 'recurringAppliedBy',
  'themeModeOf', 'resolveThemeFor', 'SYNC_LABEL', 'syncStatusText', 'syncStatusPill'];

const api = new Function(`${code}\nreturn { ${exported.join(', ')} };`)();

/* ---------------- 검사 도구 ---------------- */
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
async function asyncCheck(name, fn) {
  try { await fn(); passed++; } catch (e) { failures.push(`${name} — ${e.message}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ================= budgetPlan ================= */
check('예산 0이면 null', () => eq(api.budgetPlan(100000, 0, 10, 30), null));
check('예산 음수·NaN이면 null', () => {
  eq(api.budgetPlan(1, -5, 10, 30), null);
  eq(api.budgetPlan(1, NaN, 10, 30), null);
  eq(api.budgetPlan(1, null, 10, 30), null);
});
check('기간 첫날 — 0% 사용, 하루 권장액', () => {
  const p = api.budgetPlan(0, 1000000, 30, 30);
  eq(p.pct, 0); eq(p.barPct, 0); eq(p.remain, 1000000); eq(p.over, false);
  eq(p.dailyAllowance, 33333); eq(p.level, 'safe'); eq(p.daysLeft, 30); eq(p.daysTotal, 30);
  eq(p.elapsedDays, 1); eq(p.expected, 33333); eq(p.pace, -33333);
});
check('절반 사용 — 50%, 남은 날 기준 하루 권장액', () => {
  const p = api.budgetPlan(500000, 1000000, 15, 30);
  eq(p.pct, 50); eq(p.remain, 500000); eq(p.dailyAllowance, 33333);
  eq(p.elapsedDays, 16); eq(p.expected, 533333); eq(p.pace, -33333); eq(p.level, 'safe');
});
check('페이스보다 많이 쓴 경우 pace 양수', () => {
  const p = api.budgetPlan(600000, 1000000, 15, 30);
  eq(p.pace, 66667); eq(p.level, 'safe');
});
check('90% 이상이면 warn', () => {
  eq(api.budgetPlan(900000, 1000000, 5, 30).level, 'warn');
  eq(api.budgetPlan(880000, 1000000, 5, 30).level, 'safe');
});
check('예산 초과 — over, barPct 100, 하루 권장 0', () => {
  const p = api.budgetPlan(1200000, 1000000, 7, 30);
  eq(p.pct, 120); eq(p.barPct, 100); eq(p.remain, -200000); eq(p.over, true);
  eq(p.dailyAllowance, 0); eq(p.level, 'over');
});
check('예산과 똑같이 쓰면 초과로 본다', () => {
  const p = api.budgetPlan(1000000, 1000000, 3, 30);
  eq(p.remain, 0); eq(p.over, true); eq(p.level, 'over'); eq(p.dailyAllowance, 0);
});
check('남은 날 0이면 done, 하루 권장 0', () => {
  const p = api.budgetPlan(100000, 1000000, 0, 30);
  ok(p.done, 'done'); eq(p.dailyAllowance, 0); eq(p.daysLeft, 0);
});
check('남은 날이 기간보다 크면 기간으로 자른다', () => {
  const p = api.budgetPlan(0, 300000, 40, 30);
  eq(p.daysLeft, 30); eq(p.dailyAllowance, 10000);
});
check('지출 음수는 0으로, 예산은 반올림', () => {
  const p = api.budgetPlan(-500, 1000000.6, 10, 30);
  eq(p.spent, 0); eq(p.budget, 1000001); eq(p.pct, 0);
});
check('예산 1원 — pct 100 이상도 barPct는 100까지', () => {
  const p = api.budgetPlan(5000, 1, 1, 1);
  eq(p.barPct, 100); eq(p.pct, 500000); eq(p.over, true);
});

/* ================= v2.47 분류별 예산 · 4칸 예산 요약 ================= */
check('cleanCategoryBudgets — 양수만 반올림, 0·음수·NaN은 뺀다', () => {
  eq(api.cleanCategoryBudgets({ '식비/카페': 400000.4, '생활비': 0, '기타': -5, '구독': 'abc', '교통/차량': '250000' }),
    { '식비/카페': 400000, '교통/차량': 250000 });
});
check('cleanCategoryBudgets — 없거나 배열·문자열이면 빈 객체', () => {
  eq(api.cleanCategoryBudgets(undefined), {});
  eq(api.cleanCategoryBudgets(null), {});
  eq(api.cleanCategoryBudgets([100]), {});
  eq(api.cleanCategoryBudgets('x'), {});
});
check('cleanCategoryBudgets — knownKeys를 주면 모르는 분류는 뺀다', () => {
  eq(api.cleanCategoryBudgets({ '식비/카페': 400000, '없는분류': 1000 }, ['식비/카페', '생활비']), { '식비/카페': 400000 });
  eq(api.cleanCategoryBudgets({ '식비/카페': 400000 }, []), {});
});
check('categoryBudgetSum — 양수만 더한다', () => {
  eq(api.categoryBudgetSum({ a: 100000, b: 250000.4, c: 0, d: -10 }), 350000);
  eq(api.categoryBudgetSum(null), 0);
  eq(api.categoryBudgetSum({}), 0);
});
check('effectiveBudget — 총 예산이 있으면 그대로, 없으면 분류별 합계로 대신', () => {
  eq(api.effectiveBudget(1000000, { '식비/카페': 400000 }), { amount: 1000000, fromCategories: false });
  eq(api.effectiveBudget(0, { '식비/카페': 400000, '생활비': 300000 }), { amount: 700000, fromCategories: true });
  eq(api.effectiveBudget(0, { '식비/카페': 0 }), { amount: 0, fromCategories: false });
  eq(api.effectiveBudget(null, null), { amount: 0, fromCategories: false });
});
check('cyclePhase — 과거/이번/미래 달 구분', () => {
  eq(api.cyclePhase('2026-11', '2026-12'), 'past');
  eq(api.cyclePhase('2026-12', '2026-12'), 'current');
  eq(api.cyclePhase('2027-01', '2026-12'), 'future');
  eq(api.cyclePhase('', '2026-12'), 'current');
});
check('budgetSummary — 이번 달 중간: 남은 금액·하루 권장(내림)·일평균(반올림)', () => {
  const s = api.budgetSummary(500000, 1000000, 'current', 30, 16, 15);
  eq(s.hasBudget, true); eq(s.remain, 500000); eq(s.pct, 50); eq(s.barPct, 50);
  eq(s.dailyAllowance, 33333); eq(s.dailyAverage, 31250); eq(s.level, 'safe'); eq(s.over, false);
  eq(s.elapsedDays, 16); eq(s.daysLeft, 15);
});
check('budgetSummary — 이번 달 첫날: 경과 1일, 하루 권장 = 예산 ÷ 전체 일수', () => {
  const s = api.budgetSummary(0, 1000000, 'current', 30, 1, 30);
  eq(s.dailyAllowance, 33333); eq(s.dailyAverage, 0); eq(s.elapsedDays, 1); eq(s.remain, 1000000);
});
check('budgetSummary — 초과 지출: 남은 금액 음수, 강조 단계 over, 하루 권장 0원', () => {
  const s = api.budgetSummary(1200000, 1000000, 'current', 30, 16, 15);
  eq(s.remain, -200000); eq(s.over, true); eq(s.level, 'over'); eq(s.pct, 120); eq(s.barPct, 100);
  eq(s.dailyAllowance, 0); eq(s.dailyAverage, 75000);
});
check('budgetSummary — 예산과 똑같이 쓰면 100% 초과 강조, 하루 권장 0원', () => {
  const s = api.budgetSummary(1000000, 1000000, 'current', 30, 10, 21);
  eq(s.remain, 0); eq(s.over, true); eq(s.level, 'over'); eq(s.dailyAllowance, 0);
});
check('budgetSummary — 80% 이상 warn, 80% 미만 safe', () => {
  eq(api.budgetSummary(800000, 1000000, 'current', 30, 10, 21).level, 'warn');
  eq(api.budgetSummary(790000, 1000000, 'current', 30, 10, 21).level, 'safe');
});
check('budgetSummary — 과거 달: 하루 권장 없음(–), 일평균은 전체 일수로 나눈다', () => {
  const s = api.budgetSummary(620000, 1000000, 'past', 30, 5, 10);
  eq(s.phase, 'past'); eq(s.dailyAllowance, null); eq(s.dailyAverage, 20667);
  eq(s.elapsedDays, 30); eq(s.daysLeft, 0); eq(s.remain, 380000); eq(s.level, 'safe');
});
check('budgetSummary — 미래 달: 하루 권장 = 예산 ÷ 전체 일수, 일평균 없음(–)', () => {
  const s = api.budgetSummary(0, 900000, 'future', 30, 20, 5);
  eq(s.phase, 'future'); eq(s.dailyAllowance, 30000); eq(s.dailyAverage, null);
  eq(s.remain, 900000); eq(s.elapsedDays, 0); eq(s.daysLeft, 30);
});
check('budgetSummary — 예산 미설정: hasBudget false, 남은 금액·하루 권장 없음, 일평균은 계산', () => {
  const s = api.budgetSummary(300000, 0, 'current', 30, 10, 21);
  eq(s.hasBudget, false); eq(s.level, 'none'); eq(s.budget, 0); eq(s.remain, null);
  eq(s.dailyAllowance, null); eq(s.dailyAverage, 30000); eq(s.pct, 0);
  eq(api.budgetSummary(0, 0, 'future', 30, 0, 30).dailyAverage, null);
  eq(api.budgetSummary(100000, 0, 'past', 30, 30, 0).dailyAverage, 3333);
});
check('budgetSummary — 범위 보정: 경과 0은 1로, 남은 일이 기간보다 크면 기간으로', () => {
  const a = api.budgetSummary(100000, 1000000, 'current', 30, 0, 40);
  eq(a.elapsedDays, 1); eq(a.daysLeft, 30); eq(a.dailyAverage, 100000); eq(a.dailyAllowance, 30000);
  const b = api.budgetSummary(-500, 1000000.6, 'current', 30, 10, 21);
  eq(b.spent, 0); eq(b.budget, 1000001); eq(b.dailyAverage, 0);
  const c = api.budgetSummary(100, 1000000, 'current', 0, 0, 0);
  eq(c.daysTotal, 1); eq(c.elapsedDays, 1); eq(c.daysLeft, 0); eq(c.dailyAllowance, 0);
});
check('categoryBudgetRows — 사용액·예산·%·단계(80% warn · 100% over), 순서는 분류 설정 순', () => {
  const rows = api.categoryBudgetRows(
    { '식비/카페': 400000, '생활비': 500000, '교통/차량': 100000, '구독': 0 },
    { '식비/카페': 200000, '생활비': 500000, '교통/차량': 85000 },
    ['생활비', '식비/카페', '교통/차량', '구독']
  );
  eq(rows.map((r) => r.key), ['생활비', '식비/카페', '교통/차량']);
  eq(rows[0].pct, 100); eq(rows[0].level, 'over'); eq(rows[0].remain, 0); eq(rows[0].barPct, 100);
  eq(rows[1].pct, 50); eq(rows[1].level, 'safe'); eq(rows[1].remain, 200000);
  eq(rows[2].pct, 85); eq(rows[2].level, 'warn'); eq(rows[2].barPct, 85);
});
check('categoryBudgetRows — 지출이 예산을 넘으면 over, barPct는 100에서 멈춘다', () => {
  const rows = api.categoryBudgetRows({ '식비/카페': 100000 }, { '식비/카페': 130000 }, []);
  eq(rows[0].pct, 130); eq(rows[0].barPct, 100); eq(rows[0].over, true); eq(rows[0].remain, -30000); eq(rows[0].level, 'over');
});
check('categoryBudgetRows — 지출 기록이 없는 분류는 0원·safe, 모르는 키는 뒤로', () => {
  const rows = api.categoryBudgetRows({ '식비/카페': 300000, '새분류': 100000 }, {}, ['식비/카페']);
  eq(rows.map((r) => r.key), ['식비/카페', '새분류']);
  eq(rows[0].spent, 0); eq(rows[0].pct, 0); eq(rows[0].level, 'safe'); eq(rows[1].spent, 0);
  eq(api.categoryBudgetRows(null, null, null), []);
});

/* ================= 검색 ================= */
const entry = {
  date: '2026-12-16', type: 'expense', category: '카페', method: '현대카드',
  account: 'acc1', amount: 12500, memo: '스타벅스 리저브', purchase: 'impulse'
};
const ctx = {
  typeLabel: (t) => (t === 'income' ? '수입' : t === 'transfer' ? '이체' : '지출'),
  accountName: (e) => (e && e.account === 'acc1' ? '생활비통장' : ''),
  purchaseLabel: (e) => (e && e.purchase === 'impulse' ? '충동구매' : '')
};
check('검색어 없으면 그대로 통과', () => {
  eq(api.searchTokens('   '), []);
  eq(api.filterEntriesBySearch([entry], '', ctx).length, 1);
  eq(api.filterEntriesBySearch([entry], null, ctx).length, 1);
});
check('메모로 찾기', () => eq(api.filterEntriesBySearch([entry], '스타벅스', ctx).length, 1));
check('분류로 찾기', () => eq(api.filterEntriesBySearch([entry], '카페', ctx).length, 1));
check('결제수단으로 찾기', () => eq(api.filterEntriesBySearch([entry], '현대', ctx).length, 1));
check('계좌 이름으로 찾기', () => eq(api.filterEntriesBySearch([entry], '생활비', ctx).length, 1));
check('금액 — 숫자와 콤마 표기 모두', () => {
  eq(api.filterEntriesBySearch([entry], '12500', ctx).length, 1);
  eq(api.filterEntriesBySearch([entry], '12,500', ctx).length, 1);
  eq(api.filterEntriesBySearch([entry], '12501', ctx).length, 0);
});
check('날짜 — 2026-12-16 · 12.16 · 12/16', () => {
  eq(api.filterEntriesBySearch([entry], '2026-12-16', ctx).length, 1);
  eq(api.filterEntriesBySearch([entry], '12.16', ctx).length, 1);
  eq(api.filterEntriesBySearch([entry], '12/16', ctx).length, 1);
});
check('여러 낱말은 모두 들어 있어야 한다(순서 무관)', () => {
  eq(api.filterEntriesBySearch([entry], '스타벅스 현대카드', ctx).length, 1);
  eq(api.filterEntriesBySearch([entry], '현대카드 스타벅스', ctx).length, 1);
  eq(api.filterEntriesBySearch([entry], '스타벅스 삼성', ctx).length, 0);
});
check('대소문자 구분 없음', () => {
  const e2 = { ...entry, memo: 'STARBUCKS' };
  eq(api.filterEntriesBySearch([e2], 'starbucks', ctx).length, 1);
});
check('구매 성격으로 찾기', () => eq(api.filterEntriesBySearch([entry], '충동', ctx).length, 1));
check('종류로 찾기', () => {
  eq(api.filterEntriesBySearch([entry], '지출', ctx).length, 1);
  eq(api.filterEntriesBySearch([entry], '수입', ctx).length, 0);
});
check('ctx 없이도 동작', () => eq(api.filterEntriesBySearch([entry], '스타벅스').length, 1));
check('목록 전체에서 골라 내기', () => {
  const list = [entry, { ...entry, memo: '점심' }, { ...entry, category: '교통' }];
  eq(api.filterEntriesBySearch(list, '카페', ctx).length, 2);
  eq(api.filterEntriesBySearch(list, '점심', ctx).length, 1);
});

/* ================= CSV ================= */
check('보통 글자는 그대로', () => eq(api.csvText('점심'), '점심'));
check('쉼표는 따옴표로 감싼다', () => eq(api.csvText('국밥, 커피'), '"국밥, 커피"'));
check('따옴표는 두 번 써서 이스케이프', () => eq(api.csvText('그 "카페"'), '"그 ""카페"""'));
check('줄바꿈은 공백으로', () => eq(api.csvText('첫줄\n둘째줄'), '첫줄 둘째줄'));
check('=,+,-,@ 로 시작하면 수식 방지', () => {
  eq(api.csvText('=SUM(A1)'), "'=SUM(A1)");
  eq(api.csvText('+1'), "'+1");
  eq(api.csvText('-1'), "'-1");
  eq(api.csvText('@cmd'), "'@cmd");
});
check('앞뒤 공백 제거', () => eq(api.csvText('  점심  '), '점심'));
check('금액 칸은 숫자 그대로', () => {
  eq(api.csvNumber(12500), '12500');
  eq(api.csvNumber(-3000), '-3000');
  eq(api.csvNumber('1234'), '1234');
  eq(api.csvNumber(null), '0');
  eq(api.csvNumber('abc'), '');
});
check('CSV 머리글', () => {
  eq(api.ledgerCsvHeader(), ['날짜', '종류', '분류', '결제수단', '계좌', '금액', '구매성격', '메모', '할부개월']);
});
check('내역 한 줄 — 열 순서와 값', () => {
  eq(api.ledgerCsvRow(entry, ctx), ['2026-12-16', '지출', '카페', '현대카드', '생활비통장', '12500', '충동구매', '스타벅스 리저브', '']);
});
check('할부 개월이 있으면 마지막 칸에', () => {
  eq(api.ledgerCsvRow({ ...entry, instMonths: 12 }, ctx)[8], '12');
});
check('빈 내역도 안전', () => {
  eq(api.ledgerCsvRow(null, ctx).length, 9);
});
check('CSV 한 장 — BOM + 머리글 + CRLF', () => {
  const csv = api.ledgerCsv([entry, { ...entry, memo: '점심' }], ctx);
  ok(csv.startsWith('\uFEFF'), 'BOM');
  ok(csv.includes('\r\n'), 'CRLF');
  const lines = csv.replace('\uFEFF', '').trimEnd().split('\r\n');
  eq(lines.length, 3);
  eq(lines[0], '날짜,종류,분류,결제수단,계좌,금액,구매성격,메모,할부개월');
  eq(lines[1], '2026-12-16,지출,카페,현대카드,생활비통장,12500,충동구매,스타벅스 리저브,');
  eq(lines[2], '2026-12-16,지출,카페,현대카드,생활비통장,12500,충동구매,점심,');
});
check('내역이 없으면 머리글 한 줄만', () => {
  const csv = api.ledgerCsv([], ctx).replace('\uFEFF', '').trimEnd().split('\r\n');
  eq(csv.length, 1);
});
check('파일 이름용 날짜', () => {
  eq(api.compactDate('2026-12-16'), '20261216');
  eq(api.compactDate('2026.12.16'), '20261216');
  eq(api.compactDate(''), '00000000');
  eq(api.compactDate(null), '00000000');
});


/* ================= 짧은 금액 표기 (제미나이 문구용) ================= */
check('76만 원 · 9.5만 원', () => {
  eq(api.manWonShort(760000), '76만 원');
  eq(api.manWonShort(95000), '9.5만 원');
  eq(api.manWonShort(287700), '28.8만 원');
});
check('1만 원 미만은 그대로, 음수는 -', () => {
  eq(api.manWonShort(5000), '5,000원');
  eq(api.manWonShort(0), '0원');
  eq(api.manWonShort(-120000), '-12만 원');
  eq(api.manWonShort(10000), '1만 원');
  eq(api.manWonShort(null), '0원');
});

/* ================= 정기 결제 적용 시점 (id 254) ================= */
check('결제일 당일이면 바로 적용된다 (due == today)', () => {
  eq(api.recurringAppliedBy('2026-12-16', '2026-12-16'), true);
});
check('결제일이 지난 뒤도 적용된다 (due < today)', () => {
  eq(api.recurringAppliedBy('2026-12-15', '2026-12-16'), true);
  eq(api.recurringAppliedBy('2026-11-30', '2026-12-16'), true);
});
check('결제일이 아직 오지 않으면 적용 전이다 (due > today)', () => {
  eq(api.recurringAppliedBy('2026-12-17', '2026-12-16'), false);
  eq(api.recurringAppliedBy('2027-01-01', '2026-12-16'), false);
});
check('날짜가 없거나 비면 적용 전', () => {
  eq(api.recurringAppliedBy('', '2026-12-16'), false);
  eq(api.recurringAppliedBy(null, '2026-12-16'), false);
  eq(api.recurringAppliedBy('2026-12-16', ''), false);
  eq(api.recurringAppliedBy(undefined, undefined), false);
});
check('연·월 경계에서도 날짜 비교가 정확하다', () => {
  eq(api.recurringAppliedBy('2026-12-31', '2027-01-01'), true);
  eq(api.recurringAppliedBy('2027-01-01', '2026-12-31'), false);
  eq(api.recurringAppliedBy('2026-02-28', '2026-03-01'), true);
});
check('시각이 붙어 있어도 날짜만 비교한다', () => {
  eq(api.recurringAppliedBy('2026-12-16T00:00:00', '2026-12-16'), true);
  eq(api.recurringAppliedBy('2026-12-17T00:00:00', '2026-12-16'), false);
});

/* ================= 화면 테마 (v2.44) ================= */
check('테마 저장값 — auto/light/dark 만 통과, 나머지는 auto', () => {
  eq(api.themeModeOf('auto'), 'auto');
  eq(api.themeModeOf('light'), 'light');
  eq(api.themeModeOf('dark'), 'dark');
  eq(api.themeModeOf(null), 'auto');
  eq(api.themeModeOf(''), 'auto');
  eq(api.themeModeOf('darkk'), 'auto');
  eq(api.themeModeOf(undefined), 'auto');
});
check('자동은 시스템 다크 설정을 따라간다', () => {
  eq(api.resolveThemeFor('auto', true), 'dark');
  eq(api.resolveThemeFor('auto', false), 'light');
  eq(api.resolveThemeFor(null, true), 'dark');
});
check('수동 선택(라이트/다크)은 시스템 설정과 무관하다', () => {
  eq(api.resolveThemeFor('dark', false), 'dark');
  eq(api.resolveThemeFor('light', true), 'light');
  eq(api.resolveThemeFor('light', false), 'light');
});

/* ================= 동기화 상태 구분 (v2.45) ================= */
check('토큰 만료(auth)는 재로그인 필요, 실제 오프라인(pending)은 오프라인 대기', () => {
  eq(api.SYNC_LABEL.auth, '재로그인 필요');
  eq(api.SYNC_LABEL.pending, '오프라인 대기');
  eq(api.syncStatusText('auth', 'off'), '재로그인 필요');
  eq(api.syncStatusText('auth', 'error'), '재로그인 필요');
  eq(api.syncStatusText('pending', 'off'), '오프라인 대기');
  eq(api.syncStatusText('pending', 'live'), '오프라인 대기');
  eq(api.syncStatusText('syncing', 'live'), '동기화 중…');
  eq(api.syncStatusText('synced', 'live'), '실시간 연결됨');
});
check('토큰 만료·오프라인 배지는 경고(is-warn)', () => {
  eq(api.syncStatusPill('auth', 'off'), 'is-warn');
  eq(api.syncStatusPill('auth', 'live'), 'is-warn');
  eq(api.syncStatusPill('pending', 'off'), 'is-warn');
  eq(api.syncStatusPill('syncing', 'off'), 'is-on is-busy');
  eq(api.syncStatusPill('synced', 'live'), 'is-ok');
  eq(api.syncStatusPill('local', 'off'), '');
});

/* ---- 동기화 엔진 구간을 그대로 읽어 가짜 전송으로 검사한다 ---- */
const engStart = html.indexOf('var SYNC_URL = ');
const engStop = html.indexOf('var MACRODROID_SQL');
if (engStart < 0 || engStop < 0 || engStop < engStart) {
  console.error('index.html 에서 CLOUD SYNC 엔진 구간을 찾지 못했습니다.');
  process.exit(2);
}
const engineCode = html.slice(engStart, engStop);
const E = new Function(`${engineCode}\nreturn { createSyncEngine, AUTH_KEY };`)();
const SYNC_UID = '11111111-2222-4333-8444-555555555555';

function makeSyncEngine(opts) {
  const o = opts || {};
  const clockT = Date.parse('2026-12-20T00:00:00.000Z');
  const session = {
    access_token: 'token-abc',
    refresh_token: o.refreshToken === undefined ? '' : o.refreshToken,
    user_id: SYNC_UID,
    email: 'a@b.c',
    token_type: 'bearer',
    expires_at: o.expiresAt === undefined ? clockT + 3600000 : o.expiresAt,
    last_synced_at: '2026-12-19T00:00:00.000Z'
  };
  const map = { [E.AUTH_KEY]: JSON.stringify(session) };
  const storage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null),
    setItem: (k, v) => { map[k] = String(v); },
    removeItem: (k) => { delete map[k]; }
  };
  const ctl = { gets: 0, posts: 0, refreshes: 0, statuses: [] };
  const data = { version: 1, entries: [] };
  const transport = {
    send(sp, cb) {
      if (String(sp.url).indexOf('/auth/v1/token') >= 0) {
        ctl.refreshes += 1;
        setTimeout(() => cb(o.refreshResponse || { ok: false, status: 400, offline: false, data: null }),
          o.refreshDelay === undefined ? 5 : o.refreshDelay);
        return;
      }
      if (sp.method === 'POST') {
        ctl.posts += 1;
        setTimeout(() => cb(o.postResponse || { ok: true, status: 201, data: [] }), 0);
        return;
      }
      ctl.gets += 1;
      setTimeout(() => cb(o.getResponse || { ok: true, status: 200, data: [] }), 0);
    }
  };
  const engine = E.createSyncEngine({
    storage,
    getData: () => data,
    setData: () => {},
    isPristine: () => false,
    onStatus: (s) => { ctl.statuses.push(s); },
    transport,
    realtime: false,
    now: () => new Date(clockT),
    delay: 5,
    pullEvery: 100000
  });
  return { engine, ctl };
}
const syncNowErr = (engine) => new Promise((resolve) => engine.syncNow((err) => resolve(err)));

await asyncCheck('토큰 갱신 실패(res.auth === true) → status auth · 재로그인 필요', async () => {
  const { engine } = makeSyncEngine({
    expiresAt: Date.parse('2026-12-19T00:00:00.000Z'), refreshToken: 'refresh-bad'
  });
  const err = await syncNowErr(engine);
  eq([err.auth, err.offline, err.status], [true, false, 0], '오류 정보');
  eq(engine.getStatus(), 'auth', '엔진 상태');
  eq(api.syncStatusText(engine.getStatus(), 'off'), '재로그인 필요', '표시 이름');
});

await asyncCheck('HTTP 401 → status auth · 재로그인 필요 (오프라인 대기 아님)', async () => {
  const { engine } = makeSyncEngine({ getResponse: { ok: false, status: 401, offline: false, data: { message: 'JWT expired' } } });
  const err = await syncNowErr(engine);
  eq([err.auth, err.offline, err.status], [true, false, 401], '오류 정보');
  eq(engine.getStatus(), 'auth', '엔진 상태');
  eq(api.syncStatusText(engine.getStatus(), 'off'), '재로그인 필요', '표시 이름');
  eq(api.syncStatusPill(engine.getStatus(), 'off'), 'is-warn', '배지');
});

await asyncCheck('HTTP 403 → status auth', async () => {
  const { engine } = makeSyncEngine({ getResponse: { ok: false, status: 403, offline: false, data: { message: 'forbidden' } } });
  const err = await syncNowErr(engine);
  eq([err.auth, err.offline, err.status], [true, false, 403], '오류 정보');
  eq(engine.getStatus(), 'auth', '엔진 상태');
});

await asyncCheck('저장(push) 401 → status auth', async () => {
  const { engine, ctl } = makeSyncEngine({ postResponse: { ok: false, status: 401, offline: false, data: { message: 'JWT expired' } } });
  engine.touch();
  for (let i = 0; i < 100 && ctl.posts < 1; i++) await sleep(10);
  await sleep(20);
  eq(ctl.posts, 1, '올리기 시도 횟수');
  eq(engine.getStatus(), 'auth', '엔진 상태');
  eq(api.syncStatusText(engine.getStatus(), 'off'), '재로그인 필요', '표시 이름');
  engine.stopRealtime();
});

await asyncCheck('실제 오프라인(res.offline === true) → status pending · 오프라인 대기', async () => {
  const { engine } = makeSyncEngine({ getResponse: { ok: false, status: 0, offline: true, data: null } });
  const err = await syncNowErr(engine);
  eq([!!err.auth, err.offline], [false, true], '오류 정보');
  eq(engine.getStatus(), 'pending', '엔진 상태');
  eq(api.syncStatusText(engine.getStatus(), 'off'), '오프라인 대기', '표시 이름');
  eq(api.syncStatusPill(engine.getStatus(), 'off'), 'is-warn', '배지');
});

await asyncCheck('일시적 서버 오류(500) → 기존처럼 status pending', async () => {
  const { engine } = makeSyncEngine({ getResponse: { ok: false, status: 500, offline: false, data: {} } });
  const err = await syncNowErr(engine);
  eq([!!err.auth, err.offline, err.status], [false, false, 500], '오류 정보');
  eq(engine.getStatus(), 'pending', '엔진 상태');
});

await asyncCheck('만료된 토큰으로 withToken 3개 동시 호출 → refresh 요청은 딱 1번, 모두 새 토큰', async () => {
  const { engine, ctl } = makeSyncEngine({
    expiresAt: Date.parse('2026-12-19T00:00:00.000Z'), refreshToken: 'refresh-ok', refreshDelay: 15,
    refreshResponse: {
      ok: true, status: 200, offline: false,
      data: {
        access_token: 'token-new', refresh_token: 'refresh-new', expires_in: 3600,
        token_type: 'bearer', user: { id: SYNC_UID, email: 'a@b.c' }
      }
    }
  });
  const out = await new Promise((resolve) => {
    const res = [];
    let done = 0;
    for (let i = 0; i < 3; i++) {
      engine.withToken((err, token) => {
        res[i] = { err: err || null, token };
        if (++done === 3) resolve(res);
      });
    }
  });
  eq(ctl.refreshes, 1, '갱신 요청 횟수');
  eq(out.map((r) => r.err), [null, null, null], '오류');
  eq(out.map((r) => r.token), ['token-new', 'token-new', 'token-new'], '받은 토큰');
});

await asyncCheck('갱신 실패해도 동시 호출은 요청 1번 · 모두 같은 오류', async () => {
  const { engine, ctl } = makeSyncEngine({
    expiresAt: Date.parse('2026-12-19T00:00:00.000Z'), refreshToken: 'refresh-bad', refreshDelay: 15
  });
  const out = await new Promise((resolve) => {
    const res = [];
    let done = 0;
    for (let i = 0; i < 3; i++) {
      engine.withToken((err, token) => {
        res[i] = { code: err && err.code, token: token || null };
        if (++done === 3) resolve(res);
      });
    }
  });
  eq(ctl.refreshes, 1, '갱신 요청 횟수');
  eq(out.map((r) => r.code), ['refresh-failed', 'refresh-failed', 'refresh-failed'], '오류 코드');
});

/* ---------------- 결과 ---------------- */
if (failures.length) {
  console.error(`✗ ${failures.length}건 실패 (통과 ${passed}건)`);
  failures.forEach((f) => console.error('  · ' + f));
  process.exit(1);
}
console.log(`✓ 웹 순수 로직 테스트 ${passed}건 통과 (budgetPlan·분류별 예산·4칸 예산 요약·검색·CSV·결제일 당일 적용·화면 테마·동기화 상태 구분)`);
