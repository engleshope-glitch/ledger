/* ============================================================================
   가계부 실시간 시세 — Supabase Edge Function `get-quotes`  (가계부 v2.19)
   ============================================================================
   하는 일
     앱이 보유 종목의 종목코드만 보내면, 그 종목들의 **현재가만** 받아 돌려준다.
     수량·평균 매수가·금액 같은 개인 정보는 받지도, 저장하지도 않는다.

   배포 방법 (한 번만)
     1. https://supabase.com/dashboard → 프로젝트 zzrgjdzybrjemkorrlmj 열기
     2. 왼쪽 Edge Functions → [Deploy a new function] → [Via Editor]
     3. Function name 에  get-quotes  라고 입력
     4. 이 파일 내용 전체를 에디터에 붙여넣고 [Deploy]
     5. (권장) 함수 화면의 Settings 에서 **Verify JWT** 를 꺼 둔다.
        앱은 로그인 중이면 로그인 토큰을, 아니면 publishable 키를 Bearer 로 보내지만,
        JWT 확인이 켜져 있으면 토큰이 만료됐을 때 실시간 시세 대신 시세 파일로 넘어간다.

   배포 확인 (브라우저 주소창에 그대로 넣기)
     https://zzrgjdzybrjemkorrlmj.supabase.co/functions/v1/get-quotes?tickers=005930,SCHD
     → {"updatedAt":"...","usdKrw":...,"quotes":{"005930":{...},"SCHD":{...}}} 가 보이면 성공.

   요청
     POST  {"tickers": ["161510", "005930", "SCHD"]}      (최대 50개, 중복 제거)
     GET   ?tickers=005930,SCHD                            (확인용)

   응답 (quotes.json 과 똑같은 모양 — 앱이 그대로 받아 쓴다)
     {"updatedAt":"2026-12-02T09:24:00+09:00","usdKrw":1327.9,
      "quotes":{"005930":{"price":198000,"currency":"KRW","name":"삼성전자","changeRate":2.48}},
      "missing":["없는종목"]}

   시세 출처
     국내(6자리 숫자·00000A 형태): 네이버 금융 모바일 basic → polling 실시간
     미국(그 밖의 티커):          야후 파이낸스 chart → 네이버 해외주식(.O/.K/.N/.A) → 나스닥
     원/달러 환율:                네이버 환율 → 야후 KRW=X

   이 파일은 타입 표기 없이 쓴 평범한 자바스크립트입니다(Deno 는 .ts 도 그대로 받습니다).
   그래서 가계부 검사(projects/ledger-tests/edge_quotes_check)가 파싱 규칙을 그대로 검사합니다.
   ========================================================================== */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const MAX_TICKERS = 50;        // 한 번에 물어볼 수 있는 종목 수
const HTTP_TIMEOUT_MS = 5000;  // 바깥 사이트 한 곳당 기다리는 시간
const FALLBACK_TIMEOUT_MS = 2500; // 두 번째 이후 출처는 더 짧게 기다린다 (한 종목이 오래 붙잡지 않게)
const TOTAL_BUDGET_MS = 12000; // 한 요청이 바깥 사이트에 쓰는 전체 시간 — 넘으면 남은 출처는 건너뛴다
const QUOTE_TTL_MS = 15000;    // 같은 종목을 15초 안에 다시 물으면 받아 둔 값을 쓴다
const FX_TTL_MS = 60000;       // 환율은 60초 동안 그대로
const PARALLEL = 6;            // 바깥 사이트에 동시에 보내는 요청 수

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0 Safari/537.36';

/* ---------- 응답 만들기 ---------- */

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': CORS_HEADERS['Access-Control-Allow-Origin'],
    'Access-Control-Allow-Headers': CORS_HEADERS['Access-Control-Allow-Headers'],
    'Access-Control-Allow-Methods': CORS_HEADERS['Access-Control-Allow-Methods'],
  };
}

function jsonResponse(body, status) {
  const headers = corsHeaders();
  headers['Content-Type'] = 'application/json; charset=utf-8';
  headers['Cache-Control'] = 'no-store';
  return new Response(JSON.stringify(body), { status: status || 200, headers: headers });
}

/* ---------- 숫자 다듬기 ---------- */

/* '194,800' / '$35.41' / '+2.48%' / '-120' 같은 문자열을 숫자로. 못 읽으면 null */
function num(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return isFinite(value) ? value : null;
  const text = String(value)
    .trim()
    .replace(/,/g, '')
    .replace(/\+/g, '')
    .replace(/[₩$원%\s]/g, '');
  if (!text || text === '-' || text === 'N/A' || text === 'null') return null;
  const match = /^-?\d+(?:\.\d+)?/.exec(text);
  if (!match) return null;
  const parsed = Number(match[0]);
  return isFinite(parsed) ? parsed : null;
}

/* 둘 중 먼저 읽히는 숫자 (closePrice 가 비면 nowVal) */
function firstNum(a, b) {
  const first = num(a);
  return first === null ? num(b) : first;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

/* 통화별 가격 다듬기 — 원화는 정수, 달러는 소수 넷째 자리까지 */
function tidyPrice(value, currency) {
  if (value === null || value === undefined || !isFinite(value) || value <= 0) return null;
  return currency === 'KRW' ? Math.round(value) : Math.round(value * 10000) / 10000;
}

/* 앱이 쓰는 시세 한 종목 모양 — {price, currency, name, changeRate} */
function makeQuote(price, currency, name, rate) {
  const tidy = tidyPrice(price, currency);
  if (!tidy) return null;
  const text = String(name === null || name === undefined ? '' : name).trim().slice(0, 60);
  const percent = num(rate);
  return {
    price: tidy,
    currency: currency,
    name: text,
    changeRate: round2(percent === null || !isFinite(percent) ? 0 : percent),
  };
}

/* ---------- 받아 둔 값 (같은 함수 인스턴스가 살아 있는 동안) ---------- */

const cache = new Map();

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (hit.until <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return hit.value;
}

function cacheSet(key, value, ttl) {
  cache.set(key, { value: value, until: Date.now() + ttl });
}

/* ---------- 바깥 사이트 JSON 받기 (실패는 null) ---------- */

/* 이 요청이 바깥 사이트에 쓸 수 있는 시간의 끝. handleTickers 맨 앞에서 정한다.
   (플랫폼의 함수 실행 시간 한도(무료 25초)를 넘기지 않도록 스스로 멈춘다) */
let deadlineAt = 0;

async function getJson(url, timeoutMs) {
  if (deadlineAt && Date.now() > deadlineAt) return null;
  const wait = Math.min(timeoutMs || HTTP_TIMEOUT_MS, deadlineAt ? Math.max(500, deadlineAt - Date.now()) : HTTP_TIMEOUT_MS);
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, wait);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        'Accept': 'application/json,text/plain,*/*',
        'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch (error) {
      return null;
    }
  } catch (error) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/* 여러 종목을 정해진 수만큼만 동시에 처리한다 (네이버·야후에 한꺼번에 몰리지 않게) */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = [];
  const total = Math.min(limit, items.length);
  for (let i = 0; i < total; i++) {
    workers.push(
      (async function () {
        while (true) {
          const index = next++;
          if (index >= items.length) return;
          out[index] = await fn(items[index]);
        }
      })(),
    );
  }
  await Promise.all(workers);
  return out;
}

/* ---------- 종목코드 ---------- */

/* 6자리 숫자(005930) 또는 5자리 숫자 + 영숫자(00000A) = 국내 종목코드 */
function isDomesticCode(ticker) {
  return /^\d{5}[0-9A-Z]$/.test(String(ticker || ''));
}

/* 들어온 요청에서 종목코드만 골라 정리한다 — 대문자, 중복 제거, 최대 50개 */
function readTickers(input) {
  const rows = Array.isArray(input) ? input : [];
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    if (row === null || row === undefined) continue;
    if (typeof row !== 'string' && typeof row !== 'number') continue;
    const ticker = String(row).replace(/\s+/g, '').toUpperCase().slice(0, 20);
    if (!ticker) continue;
    if (!/^[0-9A-Z.\-]{1,20}$/.test(ticker)) continue;
    if (seen.has(ticker)) continue;
    seen.add(ticker);
    out.push(ticker);
    if (out.length >= MAX_TICKERS) break;
  }
  return out;
}

/* ---------- 받은 JSON → 시세 (순수 함수: 검사에서 그대로 부른다) ---------- */

/* 네이버 국내 basic — closePrice, fluctuationsRatio, stockName */
function parseDomesticBasic(json) {
  if (!json || typeof json !== 'object') return null;
  return makeQuote(firstNum(json.closePrice, json.nowVal), 'KRW', json.stockName, json.fluctuationsRatio);
}

/* 네이버 polling 실시간 — datas[0] 이 같은 모양 */
function parseDomesticPolling(json) {
  if (!json || !Array.isArray(json.datas) || !json.datas.length) return null;
  const row = json.datas[0] || {};
  return makeQuote(firstNum(row.closePrice, row.nowVal), 'KRW', row.stockName, row.fluctuationsRatio);
}

/* 야후 파이낸스 chart — meta.regularMarketPrice(달러) */
function parseYahooChart(json) {
  const chart = json && json.chart ? json.chart : null;
  if (!chart || chart.error) return null;
  if (!Array.isArray(chart.result) || !chart.result.length) return null;
  const meta = (chart.result[0] || {}).meta || {};
  const price = num(meta.regularMarketPrice);
  let rate = num(meta.regularMarketChangePercent);
  if (rate === null && price) {
    const prev = firstNum(meta.chartPreviousClose, meta.previousClose);
    if (prev && prev > 0) rate = ((price - prev) / prev) * 100;
  }
  const currency = String(meta.currency || 'USD').toUpperCase() === 'KRW' ? 'KRW' : 'USD';
  return makeQuote(price, currency, meta.longName !== undefined ? meta.longName : meta.shortName, rate);
}

/* 야후 chart 에서 현재가 숫자만 (환율용 — 종목처럼 원화로 반올림하지 않는다) */
function parseYahooMetaPrice(json) {
  const chart = json && json.chart ? json.chart : null;
  if (!chart || chart.error) return null;
  if (!Array.isArray(chart.result) || !chart.result.length) return null;
  const meta = (chart.result[0] || {}).meta || {};
  return num(meta.regularMarketPrice);
}

/* 네이버 해외주식 basic — closePrice(달러), stockNameEng */
function parseNaverUs(json) {
  if (!json || typeof json !== 'object' || json.code) return null;
  const name = json.stockNameEng !== undefined ? json.stockNameEng : json.stockName;
  return makeQuote(firstNum(json.closePrice, json.nowVal), 'USD', name, json.fluctuationsRatio);
}

/* 나스닥 공개 API — primaryData.lastSalePrice '$35.41', percentageChange '+0.21%' */
function parseNasdaq(json) {
  const node = json && json.data ? json.data : null;
  if (!node || typeof node !== 'object') return null;
  const primary = node.primaryData || {};
  return makeQuote(num(primary.lastSalePrice), 'USD', node.companyName, primary.percentageChange);
}

/* 네이버 환율 — result[0].closePrice '1,327.80' */
function parseNaverFx(json) {
  if (!json || !Array.isArray(json.result) || !json.result.length) return null;
  const rate = num((json.result[0] || {}).closePrice);
  if (rate === null || !(rate > 0)) return null;
  return round2(rate);
}

/* ---------- 시세 받아 오기 (바깥 사이트) ---------- */

async function domesticQuote(code) {
  const basic = await getJson('https://m.stock.naver.com/api/stock/' + encodeURIComponent(code) + '/basic');
  const fromBasic = parseDomesticBasic(basic);
  if (fromBasic) return fromBasic;

  /* basic 이 비었거나 지연될 때 — 실시간 polling 한 번 더 */
  const polling = await getJson(
    'https://polling.finance.naver.com/api/realtime/domestic/stock/' + encodeURIComponent(code),
    FALLBACK_TIMEOUT_MS,
  );
  return parseDomesticPolling(polling);
}

/* 야후 파이낸스 chart — 미국 주식·ETF 현재가(달러). 점은 야후 표기(-)로 바꾼다 */
async function yahooQuote(symbol) {
  const yahooSymbol = symbol.replace(/\./g, '-');
  const json = await getJson(
    'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(yahooSymbol) +
      '?range=1d&interval=1d&includePrePost=false',
  );
  return parseYahooChart(json);
}

/* 네이버 해외주식 — 나스닥 .O, 아멕스 .K, 뉴욕 .N/.A 접미사를 차례로 시도 */
async function naverUsQuote(symbol) {
  const suffixes = ['.O', '.K', '.N', '.A'];
  for (const suffix of suffixes) {
    const json = await getJson(
      'https://api.stock.naver.com/stock/' + encodeURIComponent(symbol + suffix) + '/basic',
      FALLBACK_TIMEOUT_MS,
    );
    const quote = parseNaverUs(json);
    if (quote) return quote;
  }
  return null;
}

/* 나스닥 공개 API — 마지막 방어선 (ETF·주식·지수 순서) */
async function nasdaqQuote(symbol) {
  const classes = ['etf', 'stocks', 'index'];
  for (const assetclass of classes) {
    const json = await getJson(
      'https://api.nasdaq.com/api/quote/' + encodeURIComponent(symbol) + '/info?assetclass=' + assetclass,
      FALLBACK_TIMEOUT_MS,
    );
    const quote = parseNasdaq(json);
    if (quote) return quote;
  }
  return null;
}

async function usQuote(symbol) {
  const fromYahoo = await yahooQuote(symbol);
  if (fromYahoo) return fromYahoo;
  const fromNaver = await naverUsQuote(symbol);
  if (fromNaver) return fromNaver;
  return await nasdaqQuote(symbol);
}

async function usdKrwRate() {
  const cached = cacheGet('fx:usdkrw');
  if (typeof cached === 'number' && cached > 0) return cached;

  /* 1) 네이버 환율 (국내에서 가장 안정적) */
  const naver = await getJson(
    'https://m.stock.naver.com/front-api/marketIndex/prices?category=exchange&reutersCode=FX_USDKRW',
  );
  const fromNaver = parseNaverFx(naver);
  if (fromNaver) {
    cacheSet('fx:usdkrw', fromNaver, FX_TTL_MS);
    return fromNaver;
  }

  /* 2) 야후 KRW=X */
  const symbols = ['KRW=X', 'USDKRW=X'];
  for (const symbol of symbols) {
    const json = await getJson(
      'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(symbol) +
        '?range=1d&interval=1d&includePrePost=false',
      FALLBACK_TIMEOUT_MS,
    );
    const price = parseYahooMetaPrice(json);
    if (price && price > 0) {
      const rounded = round2(price);
      cacheSet('fx:usdkrw', rounded, FX_TTL_MS);
      return rounded;
    }
  }
  return null;
}

async function quoteFor(ticker) {
  const cached = cacheGet('q:' + ticker);
  if (cached && typeof cached === 'object') return cached;

  const quote = isDomesticCode(ticker) ? await domesticQuote(ticker) : await usQuote(ticker);
  if (quote) cacheSet('q:' + ticker, quote, QUOTE_TTL_MS);
  return quote;
}

/* ---------- 응답 본문 (quotes.json 과 같은 모양) ---------- */

function buildQuotesPayload(tickers, results, usdKrw, updatedAt) {
  const quotes = {};
  const missing = [];
  tickers.forEach(function (ticker, index) {
    const quote = results ? results[index] : null;
    if (quote) quotes[ticker] = quote;
    else missing.push(ticker);
  });
  return {
    updatedAt: updatedAt,
    usdKrw: usdKrw === null || usdKrw === undefined ? null : usdKrw,
    quotes: quotes,
    missing: missing,
  };
}

/* 지금 시각을 한국 시간 ISO 8601 로 — 2026-12-02T09:24:00+09:00 */
function kstNow() {
  const shifted = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return shifted.toISOString().replace(/\.\d{3}Z$/, '+09:00');
}

/* ---------- 요청 처리 ---------- */

async function handleTickers(tickers) {
  deadlineAt = Date.now() + TOTAL_BUDGET_MS;

  if (!tickers.length) {
    return jsonResponse(
      {
        ok: false,
        error: '종목코드가 없습니다. 예: {"tickers": ["005930", "SCHD"]}',
        updatedAt: kstNow(),
        usdKrw: null,
        quotes: {},
      },
      400,
    );
  }

  /* 미국 티커가 있으면 원/달러 환율도 함께 받아 둔다(앱이 원화로 환산한다) */
  const needFx = tickers.some(function (ticker) { return !isDomesticCode(ticker); });
  const pairs = await Promise.all([
    mapLimit(tickers, PARALLEL, function (ticker) { return quoteFor(ticker); }),
    needFx ? usdKrwRate() : Promise.resolve(null),
  ]);

  return jsonResponse(buildQuotesPayload(tickers, pairs[0], pairs[1], kstNow()));
}

Deno.serve(async function (req) {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 204, headers: corsHeaders() });
  }

  try {
    const url = new URL(req.url);

    if (req.method === 'GET') {
      const list = readTickers((url.searchParams.get('tickers') || '').split(','));
      if (!list.length) {
        /* 주소만 열어 봤을 때 — 배포가 됐는지 확인하는 안내 */
        return jsonResponse({
          ok: true,
          function: 'get-quotes',
          version: '2.19',
          usage: 'POST {"tickers": ["005930", "SCHD"]}',
          check: '?tickers=005930,SCHD',
          updatedAt: kstNow(),
        });
      }
      return await handleTickers(list);
    }

    if (req.method === 'POST') {
      let body = null;
      try {
        body = await req.json();
      } catch (error) {
        body = null;
      }
      const list = readTickers(body && body.tickers !== undefined ? body.tickers : body);
      return await handleTickers(list);
    }

    return jsonResponse({ ok: false, error: 'POST 또는 GET 만 받습니다' }, 405);
  } catch (error) {
    return jsonResponse(
      {
        ok: false,
        error: String((error && error.message) || error),
        updatedAt: kstNow(),
        usdKrw: null,
        quotes: {},
      },
      500,
    );
  }
});
