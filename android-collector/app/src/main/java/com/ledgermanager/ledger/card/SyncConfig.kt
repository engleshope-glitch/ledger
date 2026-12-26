package com.ledgermanager.ledger.card

/**
 * 가계부 웹앱(`ledger-v221/index.html`)에서 그대로 뽑아 온 클라우드 연결 정보.
 *
 * 웹앱의 `SYNC_URL`·`SYNC_KEY` 와 같은 값이다. 웹앱은 Supabase REST 를 직접 부르고,
 * 카드 알림은 `ingest_card_notification(p_token, p_app, p_title, p_body)` RPC 로 넣는다.
 * 앱도 같은 표·같은 함수를 쓰므로, 폰에서 자동으로 들어간 결제가 PC 가계부에도 그대로 보인다.
 */
object SyncConfig {
    const val URL = "https://zzrgjdzybrjemkorrlmj.supabase.co"
    const val KEY = "sb_publishable_1O-0pNy8_vOFMr51HHgxxg_qkt8d4wm"

    /** 웹앱이 쓰는 개인 토큰 키(가계부 앱과 같은 값을 공유한다). */
    const val CARD_TOKEN_KEY = "jinhyun.ledger.cardToken.v1"

    /** 웹앱이 쓰는 로그인 정보 키. */
    const val AUTH_KEY = "jinhyun.ledger.auth.v1"

    const val RPC_INGEST = "/rest/v1/rpc/ingest_card_notification"
    const val TABLE_TOKENS = "/rest/v1/ledger_webhook_tokens"
    const val AUTH_REFRESH = "/auth/v1/token?grant_type=refresh_token"

    /** 수집기 적응 — 웹앱 `☁️ 클라우드 동기화` 로그인과 같은 Supabase Auth 비밀번호 로그인. */
    const val AUTH_PASSWORD = "/auth/v1/token?grant_type=password"

    /** 화면의 `웹앱 열기` 버튼이 여는 가계부 PWA 주소. */
    const val WEB_APP_URL = "https://engleshope-glitch.github.io/ledger/"
}
