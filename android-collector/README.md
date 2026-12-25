# 💳 가계부 카드알림 수집기 (Android · v1.0.0)

가계부 화면은 **웹앱(PWA, `https://engleshope-glitch.github.io/ledger/`)** 으로 쓰고,
이 초경량 앱은 **카드 결제 알림을 읽어 가계부로 보내는 일만** 하는 별도 APK입니다.

| 항목 | 값 |
| --- | --- |
| 앱 이름 | 카드알림 수집기 |
| applicationId | `com.ledgermanager.ledger.collector` (기존 가계부 앱 `com.ledgermanager.ledger` 와 달라 **공존 설치**) |
| namespace | `com.ledgermanager.ledger` (재사용 모듈을 고치지 않으려고 코드 패키지는 기존 앱과 같음) |
| versionCode · versionName | `1` · `1.0.0` (`debug` 는 `1.0.0-debug`) |
| minSdk · targetSdk · compileSdk | `26` · `35` · `35` |
| 빌드 | JDK 17 · AGP 8.7.3 · Kotlin 2.0.21 · Gradle wrapper 8.9 |
| 외부 라이브러리 | **없음** (`testImplementation("junit:junit:4.13.2")` 만) — Android 프레임워크 API + `HttpURLConnection` |
| APK 산출물 | `app/build/outputs/apk/debug/app-debug.apk` → `downloads/ledger-collector-v1.0.0-debug.apk` |

## 왜 이 폴더가 필요한가 · 어디서 가져왔나

- `engleshope-glitch/ledger` 저장소에는 **웹앱(`index.html` 등)만 있고 Android 코드가 없습니다.**
- 기존 가계부 Android 앱은 **`engleshope-glitch/secretray/android-apps/ledger-app/`** (v1.0.23, 패키지 `com.ledgermanager.ledger`, WebView+위젯+알림수집 통합본)에 있었습니다.
- 이 프로젝트는 그 `ledger-app` 의 **카드 알림 수집 모듈을 읽기 전용으로 가져와** WebView·웹 에셋(약 3MB 폰트)·위젯·Compose·WorkManager·coroutines 를 모두 덜어 낸 분리 앱입니다. `secretray` 저장소와 기존 `ledger` 웹앱 파일은 한 글자도 수정하지 않았습니다.
- 원본 출처 커밋: `secretray` `bfd7335bfd107d96ac87610438c51726297d9350` (2026-12-24 19:48:30 +0900) 시점의 `android-apps/ledger-app` v1.0.23.

### 그대로 가져온 모듈 (원본 로직 유지)

| 파일 | 역할 |
| --- | --- |
| `core/CardAlert.kt` | 한국 카드사 알림 파서(`CardAlertParser`)·중복 판정 — **한 글자도 바꾸지 않음** |
| `core/json/Json.kt` | 자체 JSON 값 모델(원문 숫자·키 순서 보존) |
| `card/CardNotificationListenerService.kt` | `NotificationListenerService` — 본문 extras 합치기·필터·대기열·로그 (적응 1곳: coroutines → 단일 스레드 `ExecutorService`) |
| `card/CardGateway.kt` | 로그인 연장·개인 토큰 확보·RPC 전송·재시도 (적응: `suspend`/`withContext` → 작업 스레드에서 부르는 일반 함수) |
| `card/SupabaseClient.kt` | REST 호출(토큰 조회/발급·`ingest_card_notification`) **+ 수집기용 비밀번호 로그인 추가** |
| `card/HttpClient.kt` | `HttpURLConnection` 래퍼(예외를 결과로) — 그대로 |
| `card/CardUiNotifier.kt` | 화면 상태 새로고침 알림 — 그대로 |
| `card/SyncConfig.kt` | Supabase URL·publishable key·표/함수 경로 (수집기용 로그인 경로·웹앱 URL 추가) |
| `data/AuthSession.kt` | 세션 저장 모양·토큰 만료 규칙 — 그대로 |
| `data/CardPrefs.kt` | 대기열·로그·최근 결제·중복 서명 저장 + 수집기용 카운터·마지막 이메일 추가, 위젯 스타일 저장 제거 |
| `work/CardDrainWorker.kt` | 오프라인 대기열 재전송 — WorkManager(`CoroutineWorker`) 대신 프레임워크 `JobService`+`JobScheduler` 로 같은 규칙(`DrainPolicy`, 최대 8회) |
| `res/drawable/ic_launcher_*.xml`, `res/xml/data_extraction_rules.xml` | 런처 아이콘·추출 규칙 — 그대로 |

### 새로 만든 파일

- `MainActivity.kt` + `res/layout/activity_main.xml` — 이 앱의 **유일한 화면 1장**
  1. **수집 상태**: 카드 알림 수집 일시정지 토글(`CardPrefs.enabled`), 알림 접근 권한 상태 + 바로가기(`ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS`, 실패 시 `ACTION_NOTIFICATION_LISTENER_SETTINGS`), Android 13+ '제한된 설정' 안내 + `앱 정보` 바로가기, 서비스 연결 상태, **수신/보냄/대기 건수**, **최근 전송 시각**, 최근 받은 알림 시각, `↻ 대기 중인 결제 다시 보내기`
  2. **가계부 계정(클라우드 동기화)**: 웹앱과 같은 이메일·비밀번호로 Supabase Auth 로그인(`POST /auth/v1/token?grant_type=password`), 로그아웃 — 비밀번호는 저장하지 않음
  3. **최근 자동 인식·기록**: 보냄/대기/건너뜀 + 이유 20줄
  4. **가계부 웹앱 열기** / 웹 주소 복사
  5. 동작 설명 · 버전
- `CollectorApplication.kt` — 앱 시작 시 못 보낸 대기열이 있으면 재전송 예약
- 리소스(`values/strings.xml`·`colors.xml`·`themes.xml`, `values-night/*`, `layout/activity_main.xml`, `drawable/card_bg.xml`·`card_subtle_bg.xml`·`input_bg.xml`)

## 권한

| 권한 | 쓰는 곳 |
| --- | --- |
| `android.permission.INTERNET` | Supabase 로그인·토큰·알림 전송 |
| `android.permission.ACCESS_NETWORK_STATE` | 오프라인 재전송 예약(JobScheduler) |
| `android.permission.BIND_NOTIFICATION_LISTENER_SERVICE` | 서비스 선언용 — 사용자가 `알림 접근 권한`에서 켤 때만 동작 |

- **`RECEIVE_SMS` 권한은 없습니다.** 문자 앱이 띄우는 `[Web발신] … 승인` 알림도 알림 접근 권한(`NotificationListenerService`)으로 읽습니다.
- `android:allowBackup="false"` · `android:usesCleartextTraffic="false"` · 비밀 키/비밀번호 하드코딩 없음(공개 publishable key 만 `SyncConfig` 에 있음).

## 데이터 경로 (기존과 100% 같은 스키마)

1. 카드사 앱·월렛·문자 앱 알림 → `CardNotificationListenerService` → `CardAlertParser` 로 결제(승인)만 추림(취소·거절·입금·광고 제외, 같은 날짜·금액 3분 중복 1건만)
2. 로그인 세션(`AuthSession`)으로 `ledger_webhook_tokens` 에서 개인 토큰(`lk_…`)을 찾거나 없으면 새로 발급
3. `POST /rest/v1/rpc/ingest_card_notification` (`p_token`, `p_app`, `p_title`, `p_body`) — 기존 MacroDroid·기존 앱과 같은 함수
4. 가계부 웹앱이 열릴 때 `ledger_inbox` 를 폴링해 지출 내역으로 자동 변환 (`index.html` 의 기존 로직 그대로)
5. 오프라인이거나 로그인이 만료되면 `ledger_card` SharedPreferences 대기열에 쌓아 두고 `JobScheduler`(네트워크 연결 시, 2분 지수 백오프)로 재전송

Supabase 주소 `https://zzrgjdzybrjemkorrlmj.supabase.co`, publishable key `sb_publishable_…` 는 기존 `SyncConfig.kt` 와 같은 공개 값입니다.

## 빌드 · 테스트

```sh
cd android-collector
./build.sh :app:testDebugUnitTest   # 단위 테스트 66건
./build.sh :app:lintRelease         # lint 오류 0 (경고 3건: mipmap-anydpi-v26 qualifier·ButtonStyle)
./build.sh :app:assembleDebug       # app/build/outputs/apk/debug/app-debug.apk (디버그 키 v2 서명)
```

- `build.sh` 는 `/workspace/.toolchain` 의 JDK 17·Android SDK 35 와 캐시된 Gradle 홈(`/workspace/tmp/gradle-home`)을 씁니다.
- 릴리스 서명은 `keystore.properties` 또는 환경 변수 `LEDGER_COLLECTOR_KEYSTORE_FILE`·`LEDGER_COLLECTOR_KEYSTORE_PASSWORD`·`LEDGER_COLLECTOR_KEY_ALIAS` 로 받습니다(저장소에 올리지 않음).

### v1.0.0 검증 결과

- 단위 테스트 **66/66 통과**
  - `CardAlertParserTest` 34 (원본 파서 테스트 그대로)
  - `CardGatewayTest` 9 (실제 로컬 소켓으로 토큰·RPC·갱신·재시도 확인)
  - `CardDrainTest` 3 (대기열 재전송)
  - `AuthSessionTest` 5 (세션 모양·만료)
  - `SupabaseSignInTest` 5 (수집기 추가: 비밀번호 로그인·오류 안내)
  - `CollectorConfigTest` 6 (매니페스트·권한·공존 패키지·파서 규칙·비밀 키 없음)
  - `DrainPolicyTest` 4 (JobScheduler 재시도 규칙)
- `lintRelease`: **오류 0** (경고 3)
- APK: `/workspace/downloads/ledger-collector-v1.0.0-debug.apk`
  - 크기 **927,167 bytes** (약 0.88 MiB)
  - SHA-256 `446299b0871cac1ee8bf16c187871f15d7595c32912220a8d5cdce9c3247908c`
  - `apksigner verify`: **Verified using v2 scheme: true** (v1 false, v3 false) · 서명자 `CN=Android Debug` (SHA-256 `48301618…6e7dd6`)
  - `aapt2 dump badging`: `package name='com.ledgermanager.ledger.collector' versionCode='1' versionName='1.0.0-debug' minSdkVersion='26' targetSdkVersion='35' application-label='카드알림 수집기' provides-component:'notification-listener'`, 권한 `INTERNET`·`ACCESS_NETWORK_STATE` 뿐

## 실기기 설치 · 권한 허용 순서

1. 휴대폰에서 `ledger-collector-v1.0.0-debug.apk` 를 받아 설치합니다(출처를 모르는 앱 설치 허용 필요). 기존 **가계부** 앱이 설치돼 있어도 패키지가 달라 **함께 설치**됩니다.
2. **카드알림 수집기** 앱을 엽니다.
3. `☁️ 가계부 계정` 에서 가계부 웹앱과 **같은 이메일·비밀번호**로 `로그인` 합니다 → `… 계정으로 로그인됨` 확인.
4. `알림 접근 권한 설정` 을 눌러 **카드알림 수집기** 를 켭니다(Android 11+ 는 이 앱 항목 상세로 바로 이동).
   - **Android 13 이상**에서 `제한된 설정` 때문에 켜지지 않으면 `앱 정보 · 제한된 설정` → 오른쪽 위 ⋮ → **제한된 설정 허용** → 다시 4번.
5. 화면에 `알림 접근 권한: 허용됨` · `알림 서비스 연결됨` 이 보이면 준비 끝. (`수집 일시정지` 스위치로 언제든 멈출 수 있습니다.)
6. 카드로 결제한 뒤 앱의 `최근 자동 인식 · 기록` 에 `기록됨` 이 찍히고 `최근 전송` 시각이 올라가는지 확인 → `가계부 웹앱 열기` 로 웹앱을 열어 지출 내역에 자동 입력됐는지 확인합니다.

> 디버그 APK 는 AGP 디버그 키로 서명돼 있습니다. 기존 가계부 앱과 서명이 달라도 패키지가 달라 공존 설치에 문제없습니다. 나중에 릴리스 키로 서명한 APK 로 바꿀 때는 한 번 지우고 설치해야 할 수 있습니다.

## 기존 통합 앱(`secretray/android-apps/ledger-app`)과의 차이

| | 기존 가계부 앱 v1.0.23 | 카드알림 수집기 v1.0.0 |
| --- | --- | --- |
| 화면 | WebView 웹앱 전체 + 설정 2장 | **1장** (로그인·상태·기록·웹앱 열기) |
| 앱 크기 | 웹 에셋·폰트 3MB+ 포함 | **약 0.88 MiB** |
| 위젯 `＋ 빠른 기록` | 있음 | 없음 (웹앱에서 기록) |
| 카드 알림 수집 | 있음 (웹앱 로그인 세션을 WebView localStorage 에서 사용) | **같은 로직 재사용** · 자체 이메일 로그인 화면 |
| 오프라인 재전송 | WorkManager | `JobScheduler` (외부 라이브러리 없이 같은 규칙) |
| 외부 라이브러리 | Compose·AndroidX·WorkManager·coroutines | **0** |

기존 앱과 웹앱은 그대로 두었고, 수집기만 설치해도 기존 계정·`ledger_inbox`·`ledger_state` 데이터와 호환됩니다. 기존 가계부 앱을 계속 쓰면서 이 앱을 함께 설치하면 카드 알림이 **양쪽에서** 가계부로 보내질 수 있으니, 수집기로 전환한 뒤에는 기존 앱의 알림 접근 권한을 끄거나 앱을 지우는 것을 권합니다.
