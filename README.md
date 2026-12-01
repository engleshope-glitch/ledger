# 15일 가계부

15일 기준으로 한 달을 결산하는 개인 가계부 웹앱입니다. 결제일이 15일인 생활비 계좌 기준으로
이번 달과 지난 달을 나눠 보고, 주별 · 카드별 · 계좌별 · 고정지출 · 구독 · 할부를 한 화면에서 봅니다.

- 단일 HTML 파일 (`index.html`) — 빌드 과정 없음, 외부 라이브러리 없음
- 기본은 브라우저 `localStorage` 에만 저장됩니다. 로그인하지 않으면 서버로 아무것도 보내지 않습니다.
- 홈 화면에 추가하면 앱처럼 전체 화면으로 열립니다 (PWA 매니페스트 + 아이콘 포함)

## 보기

- 앱: https://engleshope-glitch.github.io/ledger/
- 저장소: https://github.com/engleshope-glitch/ledger

## 휴대폰 홈 화면에 추가하기

Android Chrome / Samsung Internet: 앱 주소를 연 뒤 우측 상단 ⋮ 메뉴 → **홈 화면에 추가**.
데스크톱 Chrome: 주소창 오른쪽의 설치 아이콘.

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

문법(esprima) · 계산 로직 · 10개 기능의 UI 흐름 · 동기화 엔진(모의 `fetch`) · 두 사본 일치까지 확인합니다.

## 백업

앱 안의 설정에서 JSON으로 내보내기/불러오기가 됩니다. 브라우저 저장소를 지우면 데이터가
사라지므로 가끔 내보내 두는 것을 권합니다.
