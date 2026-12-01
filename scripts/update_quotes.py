#!/usr/bin/env python3
"""가계부 앱용 주식 시세 수집 스크립트 (v2.17).

tickers.json 에 적힌 종목의 **현재가만** 받아 quotes.json 으로 저장한다.
보유 수량·평균 매수가·금액 같은 개인 정보는 읽지도 쓰지도 않는다.

- 국내 주식·ETF : 네이버 금융 모바일 API (실패하면 polling API 로 한 번 더)
- 미국 주식·ETF : 야후 파이낸스 chart API (달러 가격 그대로)
- 원/달러 환율   : 야후 파이낸스 KRW=X (미국 종목을 원화로 환산할 때 앱이 쓴다)

외부 패키지 없이 표준 라이브러리만 쓴다. GitHub Actions 러너에서 그대로 돈다.

사용:
    python3 scripts/update_quotes.py                 # 저장소 루트 기준 tickers.json → quotes.json
    python3 scripts/update_quotes.py --tickers tickers.json --out quotes.json
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")
TIMEOUT = 15
TRIES = 3


# --------------------------------------------------------------------------- #
# 공통 유틸
# --------------------------------------------------------------------------- #
def fetch_json(url: str, quiet: bool = False, tries: int = TRIES):
    """URL 을 받아 JSON 으로 돌려준다. 실패하면 None (예외는 삼키고 경고만).

    404 처럼 다시 불러도 결과가 같은 응답은 재시도하지 않는다(없는 종목을 빨리 건너뛰도록).
    """
    last = None
    for attempt in range(1, max(1, tries) + 1):
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": UA,
                "Accept": "application/json,text/plain,*/*",
                "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8",
            })
            with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
                raw = resp.read()
            return json.loads(raw.decode("utf-8", "replace"))
        except urllib.error.HTTPError as exc:
            last = exc
            if 400 <= exc.code < 500 and exc.code not in (408, 429):
                break
            if attempt < tries:
                time.sleep(1.5 * attempt)
        except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
            last = exc
            if attempt < tries:
                time.sleep(1.5 * attempt)
    if not quiet:
        print(f"  ! 요청 실패: {url} ({last})", file=sys.stderr)
    return None


def num(value):
    """'194,800' / '1.62' / '-120' 같은 문자열을 숫자로. 못 읽으면 None."""
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    text = (str(value).strip().replace(",", "").replace("+", "")
            .replace("$", "").replace("₩", "").replace("원", "").replace("%", "").strip())
    if not text or text in {"-", "N/A", "null"}:
        return None
    match = re.match(r"^-?\d+(?:\.\d+)?", text)
    if not match:
        return None
    try:
        return float(match.group(0))
    except ValueError:
        return None


def tidy_price(value, currency: str):
    """통화별로 가격을 다듬는다 — 원화는 정수, 달러는 소수 둘째 자리."""
    if value is None or value <= 0:
        return None
    if currency == "KRW":
        return int(round(value))
    return round(value, 4)


# --------------------------------------------------------------------------- #
# 국내 (네이버 금융)
# --------------------------------------------------------------------------- #
def quote_kr(code: str):
    """국내 주식·ETF 현재가. 네이버 모바일 basic → polling 순서로 시도."""
    basic = fetch_json(f"https://m.stock.naver.com/api/stock/{code}/basic")
    if isinstance(basic, dict) and num(basic.get("closePrice")) is not None:
        price = tidy_price(num(basic.get("closePrice")), "KRW")
        if price:
            return {
                "price": price,
                "currency": "KRW",
                "name": str(basic.get("stockName") or "").strip(),
                "changeRate": round(num(basic.get("fluctuationsRatio")) or 0.0, 2),
            }

    polling = fetch_json(f"https://polling.finance.naver.com/api/realtime/domestic/stock/{code}")
    if isinstance(polling, dict):
        rows = polling.get("datas")
        if isinstance(rows, list) and rows:
            row = rows[0] or {}
            price = tidy_price(num(row.get("closePrice")), "KRW")
            if price:
                return {
                    "price": price,
                    "currency": "KRW",
                    "name": str(row.get("stockName") or "").strip(),
                    "changeRate": round(num(row.get("fluctuationsRatio")) or 0.0, 2),
                }
    return None


# --------------------------------------------------------------------------- #
# 미국 (야후 파이낸스)
# --------------------------------------------------------------------------- #
def yahoo_meta(symbol: str, quiet: bool = False):
    url = ("https://query1.finance.yahoo.com/v8/finance/chart/"
           f"{urllib.request.quote(symbol)}?range=1d&interval=1d&includePrePost=false")
    data = fetch_json(url, quiet=quiet)
    if not isinstance(data, dict):
        return None
    chart = data.get("chart") or {}
    if chart.get("error"):
        return None
    results = chart.get("result")
    if not isinstance(results, list) or not results:
        return None
    return (results[0] or {}).get("meta") or None


def _us_quote(price, name, rate, currency="USD"):
    price = tidy_price(price, currency)
    if not price:
        return None
    return {
        "price": price,
        "currency": currency,
        "name": str(name or "").strip(),
        "changeRate": round(rate or 0.0, 2),
    }


def us_yahoo(symbol: str):
    meta = yahoo_meta(symbol, quiet=True)
    if not meta:
        return None
    price = num(meta.get("regularMarketPrice"))
    rate = num(meta.get("regularMarketChangePercent"))
    if rate is None and price:
        prev = num(meta.get("chartPreviousClose")) or num(meta.get("previousClose"))
        if prev and prev > 0:
            rate = (price - prev) / prev * 100
    return _us_quote(price, meta.get("longName") or meta.get("shortName"), rate,
                     str(meta.get("currency") or "USD").upper())


def us_naver(symbol: str):
    """네이버 해외주식 — 나스닥 .O, 뉴욕·아멕스 .K 접미사를 차례로 시도한다."""
    for suffix in (".O", ".K", ".N", ".A", ""):
        data = fetch_json(f"https://api.stock.naver.com/stock/{symbol}{suffix}/basic", quiet=True, tries=1)
        if not isinstance(data, dict):
            continue
        price = num(data.get("closePrice"))
        if not price:
            continue
        return _us_quote(price, data.get("stockNameEng") or data.get("stockName"),
                         num(data.get("fluctuationsRatio")))
    return None


def us_nasdaq(symbol: str):
    """나스닥 공개 API(마지막 방어선). ETF·주식·지수를 차례로 시도한다."""
    for asset in ("etf", "stocks", "index"):
        data = fetch_json(f"https://api.nasdaq.com/api/quote/{symbol}/info?assetclass={asset}", quiet=True)
        node = (data or {}).get("data") if isinstance(data, dict) else None
        if not isinstance(node, dict):
            continue
        primary = node.get("primaryData") or {}
        price = num(primary.get("lastSalePrice"))
        if not price:
            continue
        return _us_quote(price, node.get("companyName"), num(primary.get("percentageChange")))
    return None


def quote_us(symbol: str):
    """미국 종목 현재가 — 야후 → 네이버 해외주식 → 나스닥 순으로 시도."""
    for source in (us_yahoo, us_naver, us_nasdaq):
        quote = source(symbol)
        if quote:
            return quote
    return None


def usd_krw_rate(previous=None):
    """원/달러 환율. 못 받으면 지난 quotes.json 값을 그대로 쓴다."""
    for symbol in ("KRW=X", "USDKRW=X"):
        meta = yahoo_meta(symbol, quiet=True)
        if meta:
            rate = num(meta.get("regularMarketPrice"))
            if rate and rate > 0:
                return round(rate, 2), "yahoo"
    fx = fetch_json("https://m.stock.naver.com/front-api/marketIndex/prices"
                    "?category=exchange&reutersCode=FX_USDKRW", quiet=True)
    if isinstance(fx, dict):
        rows = fx.get("result")
        if isinstance(rows, list) and rows:
            rate = num((rows[0] or {}).get("closePrice"))
            if rate and rate > 0:
                return round(rate, 2), "naver"
    if previous and num(previous) and num(previous) > 0:
        return round(num(previous), 2), "이전 값"
    return None, "없음"


# --------------------------------------------------------------------------- #
# 입출력
# --------------------------------------------------------------------------- #
def load_tickers(path: str):
    with open(path, encoding="utf-8") as fp:
        raw = json.load(fp)
    rows = raw.get("tickers") if isinstance(raw, dict) else raw
    if not isinstance(rows, list):
        raise ValueError("tickers.json 은 [{\"ticker\": ..., \"market\": ...}] 배열이어야 합니다")
    out, seen = [], set()
    for item in rows:
        if not isinstance(item, dict):
            print(f"  ! 종목 항목을 건너뜁니다: {item!r}", file=sys.stderr)
            continue
        ticker = str(item.get("ticker") or "").strip()
        if not ticker:
            continue
        market = str(item.get("market") or "").strip().upper()
        if market not in {"KR", "US"}:
            market = "KR" if re.fullmatch(r"\d{6}", ticker) else "US"
        key = ticker.upper()
        if key in seen:
            continue
        seen.add(key)
        out.append({
            "ticker": ticker if market == "KR" else ticker.upper(),
            "market": market,
            "name": str(item.get("name") or "").strip(),
        })
    return out


def load_previous(path: str):
    try:
        with open(path, encoding="utf-8") as fp:
            data = json.load(fp)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def main(argv=None):
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    parser = argparse.ArgumentParser(description="가계부용 주식 시세를 quotes.json 으로 저장합니다")
    parser.add_argument("--tickers", default=os.path.join(root, "tickers.json"))
    parser.add_argument("--out", default=os.path.join(root, "quotes.json"))
    args = parser.parse_args(argv)

    tickers = load_tickers(args.tickers)
    previous = load_previous(args.out)
    prev_quotes = previous.get("quotes") if isinstance(previous.get("quotes"), dict) else {}

    print(f"종목 {len(tickers)}개 시세 조회 — {datetime.now(KST).strftime('%Y-%m-%d %H:%M:%S KST')}")

    quotes, failed = {}, []
    for row in tickers:
        ticker, market = row["ticker"], row["market"]
        quote = quote_kr(ticker) if market == "KR" else quote_us(ticker)
        if quote and quote.get("price"):
            if not quote.get("name"):
                quote["name"] = row.get("name") or ticker
            quotes[ticker] = quote
            print(f"  ✓ {ticker:>8}  {quote['name'][:28]:<30} {quote['price']:>12} {quote['currency']}  {quote['changeRate']:+.2f}%")
            continue

        # 이번에 못 받았으면 지난 값을 그대로 둔다 (앱에서 가격이 사라지지 않게)
        old = prev_quotes.get(ticker) or next((v for k, v in prev_quotes.items() if str(k).upper() == ticker.upper()), None)
        if isinstance(old, dict) and old.get("price"):
            quotes[ticker] = old
            failed.append(ticker)
            print(f"  ~ {ticker:>8}  지난 값 유지 ({old.get('price')} {old.get('currency', '')})", file=sys.stderr)
        else:
            failed.append(ticker)
            print(f"  ✗ {ticker:>8}  시세를 받지 못했습니다", file=sys.stderr)

    need_fx = any(q.get("currency") == "USD" for q in quotes.values())
    usd_krw, fx_source = (usd_krw_rate(previous.get("usdKrw")) if need_fx else (None, "필요 없음"))
    if need_fx and not usd_krw:
        print("  ! 원/달러 환율을 받지 못했습니다 — 미국 종목은 앱에서 환산되지 않습니다", file=sys.stderr)

    stamp = datetime.now(KST).isoformat(timespec="seconds")
    # 시세가 지난번과 똑같으면 기준 시각도 그대로 둔다 — 같은 내용으로 커밋이 쌓이지 않게.
    same = (isinstance(previous.get("quotes"), dict)
            and previous.get("quotes") == quotes
            and previous.get("usdKrw") == usd_krw
            and previous.get("updatedAt"))
    if same:
        stamp = previous["updatedAt"]
    payload = {
        "updatedAt": stamp,
        "usdKrw": usd_krw,
        "quotes": quotes,
    }

    tmp = args.out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fp:
        json.dump(payload, fp, ensure_ascii=False, indent=2)
        fp.write("\n")
    os.replace(tmp, args.out)

    print(f"저장: {args.out} · 시세 {len(quotes)}개" + (f" · 환율 {usd_krw} ({fx_source})" if usd_krw else ""))
    if failed:
        print(f"받지 못한 종목: {', '.join(failed)}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
