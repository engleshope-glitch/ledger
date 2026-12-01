# 15일 가계부

15일 기준으로 한 달을 결산하는 개인 가계부 웹앱입니다. 결제일이 15일인 생활비 계좌 기준으로
이번 달과 지난 달을 나눠 보고, 주별 · 카드별 · 계좌별 · 고정지출 · 구독 · 할부를 한 화면에서 봅니다.

## 결산 주기와 카드 청구

- **급여일 결산**: 매월 15일부터 다음 달 14일까지. 15일이 토요일이면 14일(금), 일요일이면 13일(금)부터 시작합니다.
  (예: 2026년 11월은 11.13 ~ 12.14) 고정지출·구독·할부는 결산마다 정확히 한 번씩 잡합니다.
- **카드별 보기**는 두 가지로 봅니다.
  - `월급 주기 사용분` — 급여일 결산 안에서 그 카드로 쓴 금액
  - `카드사 청구 예정액` — 카드사 이용기간(청구 기준)으로 계산한 이번 결제 예정액.
    카드사 청구일은 주말과 상관없이 그대로 두고, 카드마다 이용기간을 따로 정합니다(기본 1일~말일).
    `설정 › 항목 설정` 또는 카드별 화면의 **이용기간** 버튼에서 바꿀 수 있고, 그 설정은 클라우드 동기화·JSON 백업에 함께 저장됩니다.

## 결제수단 · 체크카드

- **출금계좌는 계좌에서 바로 나가는 결제에만** 묻습니다. 현금·계좌이체·자동이체는 출금계좌를 고르고(비워 둘 수도 있음),
  신용카드·체크카드는 출금계좌 칸 없이 기록됩니다. `이체` 탭은 그대로 출금계좌 → 입금계좌입니다.
- **체크카드**: `설정 › 항목 설정 › 카드·결제수단` 에서 카드 유형을 **신용카드(기본) / 체크카드** 로 고르고,
  체크카드에는 **연결 계좌**를 한 번 지정합니다. 체크카드로 쓴 지출은 그 계좌 잔액에서 **바로 차감**되고,
  카드사 청구 예정액이 아니라 **즉시 출금**으로 따로 표시됩니다(카드별 뱃지 `체크`). 체크카드는 할부 없이 일시불로 기록됩니다.
- 카드 유형·연결 계좌는 클라우드 동기화와 JSON 백업에 함께 저장되고, 유형이 없는 기존 데이터는 모두 신용카드로 읽힙니다.

- 단일 HTML 파일 (`index.html`) — 빌드 과정 없음, 외부 라이브러리 없음
- 기본은 브라우저 `localStorage` 에만 저장됩니다. 로그인하지 않으면 서버로 아무것도 보내지 않습니다.
- 홈 화면에 추가하면 앱처럼 전체 화면으로 열립니다 (PWA 매니페스트 + 아이콘 + 서비스 워커 → 설치형 앱 WebAPK)

## 보기

- 앱을 열면 **내역** 탭(지출·수입·이체 입력)부터 보입니다. 결산은 탭에서 볼 수 있습니다.
- 앱: https://engleshope-glitch.github.io/ledger/
- 저장소: https://github.com/engleshope-glitch/ledger

## 휴대폰 홈 화면에 추가하기

Android Chrome / Samsung Internet: 앱 주소를 연 뒤 우측 상단 ⋮ 메뉴 → **앱 설치** (또는 **홈 화면에 추가**).
서비스 워커(`sw.js`)가 있어 크롬에서는 독립 설치형 앱(WebAPK)으로 설치됩니다.
데스크톱 Chrome: 주소창 오른쪽의 설치 아이콘.

## 서비스 워커 (`sw.js`)

- 설치형 앱(WebAPK) 설치 요건을 채우기 위한 최소 구성입니다 (`install` / `activate` / `fetch`).
- 다른 출처 요청(Supabase API 등)은 **가로채지 않고 그대로 통과**시킵니다 — 동기화·로그인은 캐시되지 않습니다.
- 같은 출처는 **network-first**: 새 배포가 항상 먼저 보이고, 오프라인일 때만 캐시를 씁니다.
- `skipWaiting()` + `clients.claim()` 으로 새 버전이 바로 활성화됩니다.

## 아이콘

`tools/make_icons.py` 로 생성합니다 (`icon.svg`, `icon-192.png`, `icon-512.png`, maskable 2종, iOS용 180px).

```bash
python3 tools/make_icons.py
```

## 클라우드 동기화 (폰 ↔ 태블릿)

설정(⚙) 맨 위의 **☁️ 클라우드 동기화** 에서 이메일·비밀번호로 가입하거나 로그인하면,
같은 계정으로 로그인한 기기끼리 장부가 자동으로 맞춰집니다 (Supabase Auth + PostgREST, `fetch` 만 사용).

- 처음 한 번만 가입하고 메일 인증을 한 번 거치면 됩니다.
- 로그인 전에는 지금처럼 기기 안에만 저장됩니다. 로그아웃해도 기기 기록은 그대로 남습니다.
- 편집하면 800ms 뒤 클라우드에 올리고, 앱을 열거나 다시 화면으로 돌아올 때 최신 내용을 받아옵니다.
- 오프라인이면 **오프라인 대기** 로 표시하고 계속 로컬에 저장하다가, 연결되면 다시 시도합니다.
- 두 기기에서 동시에 고친 경우에는 나중에 저장한 쪽이 이깁니다.

테이블 준비 (Supabase SQL Editor):

```sql
create table if not exists public.ledger_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.ledger_state enable row level security;
create policy "own state" on public.ledger_state
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update on public.ledger_state to authenticated;
```

## 검사

```bash
python3 projects/ledger-tests/run.py
```

문법(esprima) · 계산 로직 · 결산 주기 · 카드 청구 기준 · 체크카드(연결 계좌 차감·청구 분리) · 10개 기능의 UI 흐름 · 동기화 엔진(모의 `fetch`) · 두 사본 일치까지 확인합니다.

## 백업

앱 안의 설정에서 JSON으로 내보내기/불러오기가 됩니다. 브라우저 저장소를 지우면 데이터가
사라지므로 가끔 내보내 두는 것을 권합니다.
