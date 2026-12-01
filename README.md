# 15일 가계부

15일 기준으로 한 달을 결산하는 개인 가계부 웹앱입니다. 결제일이 15일인 생활비 계좌 기준으로
이번 달과 지난 달을 나눠 보고, 주별 · 카드별 · 계좌별 · 고정지출 · 구독 · 할부를 한 화면에서 봅니다.

- 단일 HTML 파일 (`index.html`) — 빌드 과정 없음, 외부 라이브러리 없음
- 데이터는 브라우저 `localStorage` 에만 저장됩니다. 서버로 아무것도 보내지 않습니다.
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

## 백업

앱 안의 설정에서 JSON으로 내보내기/불러오기가 됩니다. 브라우저 저장소를 지우면 데이터가
사라지므로 가끔 내보내 두는 것을 권합니다.
