// 가계부 카드알림 수집기 — 최상위 빌드 파일.
// 기존 가계부 Android 앱(com.ledgermanager.ledger)과 별개 패키지(com.ledgermanager.ledger.collector)로 공존 설치됩니다.
// 플러그인 버전은 여기서 한 번만 정하고 :app 에서 적용합니다.
plugins {
    id("com.android.application") version "8.7.3" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
}
