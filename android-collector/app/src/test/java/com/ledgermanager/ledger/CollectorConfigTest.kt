package com.ledgermanager.ledger

import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 카드알림 수집기가 기기에서 조용히 막히지 않도록 고정한 설정들.
 *
 *  1. 알림 리스너 서비스 선언(BIND_NOTIFICATION_LISTENER_SERVICE + intent-filter) — SMS 권한 없이 알림으로 읽는다.
 *  2. Android 11+ 패키지 가시성 `<queries>` — 알림을 보낸 앱의 한국어 라벨을 읽는다.
 *  3. 오프라인 재전송용 JobService(BIND_JOB_SERVICE) — WorkManager 없이 프레임워크만 쓴다.
 *  4. 보안 기본값 — allowBackup=false · usesCleartextTraffic=false · 비밀 키 하드코딩 없음.
 *  5. 기존 앱과 다른 applicationId 로 공존 설치되고, 외부 라이브러리 의존이 없다.
 *  6. 파서 규칙(₩ 금액 · 일시불 · KB Pay·하나Pay·신한 SOL · 이용내역 제외)이 원본과 같다.
 */
class CollectorConfigTest {

    private fun find(relative: String): File {
        val candidates = listOf(
            File("src/main/$relative"),
            File("app/src/main/$relative"),
            File("android-collector/app/src/main/$relative"),
        )
        return candidates.firstOrNull { it.exists() }
            ?: throw AssertionError("파일을 찾지 못했습니다: $candidates")
    }

    private fun text(relative: String): String = find(relative).readText()

    @Test
    fun `매니페스트에 알림 리스너·패키지 가시성·JobService 가 있고 SMS 권한은 없다`() {
        val manifest = text("AndroidManifest.xml")
        assertTrue("queries 블록", manifest.contains("<queries>"))
        assertTrue("런처 앱 가시성", manifest.contains("android.intent.category.LAUNCHER"))
        assertTrue("삼성월렛 패키지", manifest.contains("com.samsung.android.spay"))
        assertTrue("알림 리스너 권한", manifest.contains("android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"))
        assertTrue("알림 리스너 intent-filter", manifest.contains("android.service.notification.NotificationListenerService"))
        assertTrue("재전송 JobService 권한", manifest.contains("android.permission.BIND_JOB_SERVICE"))
        assertTrue("인터넷 권한", manifest.contains("android.permission.INTERNET"))
        assertTrue("네트워크 상태 권한", manifest.contains("android.permission.ACCESS_NETWORK_STATE"))
        assertFalse("SMS 권한은 쓰지 않는다", manifest.contains("android.permission.RECEIVE_SMS"))
        assertTrue("백업 끔", manifest.contains("android:allowBackup=\"false\""))
        assertTrue("평문 통신 끔", manifest.contains("android:usesCleartextTraffic=\"false\""))
    }

    @Test
    fun `알림 리스너가 본문 extras 를 합치고 진단 상태를 남긴다`() {
        val service = text("java/com/ledgermanager/ledger/card/CardNotificationListenerService.kt")
        assertTrue("notificationText 사용", service.contains("CardAlertParser.notificationText"))
        assertTrue("큰 본문", service.contains("Notification.EXTRA_BIG_TEXT"))
        assertTrue("줄 목록", service.contains("Notification.EXTRA_TEXT_LINES"))
        assertTrue("연결 상태", service.contains("onListenerConnected"))
        assertTrue("끊김 상태", service.contains("onListenerDisconnected"))
        assertFalse("알 수 없는 패키지 때문에 중단하지 않는다", service.contains("throw"))
        assertFalse("coroutines 미사용", service.contains("kotlinx.coroutines"))
    }

    @Test
    fun `화면에 권한 바로가기·로그인·일시정지·웹앱 열기가 있다`() {
        val activity = text("java/com/ledgermanager/ledger/MainActivity.kt")
        assertTrue("리스너 목록 설정", activity.contains("ACTION_NOTIFICATION_LISTENER_SETTINGS"))
        assertTrue("리스너 상세 설정", activity.contains("ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS"))
        assertTrue("앱 정보 인텐트", activity.contains("ACTION_APPLICATION_DETAILS_SETTINGS"))
        assertTrue("웹앱 열기", activity.contains("SyncConfig.WEB_APP_URL"))
        assertTrue("로그인", activity.contains("signInWithPassword"))
        assertTrue("일시정지 토글", activity.contains("prefs.enabled = checked"))
        val layout = text("res/layout/activity_main.xml")
        for (id in listOf("switch_enabled", "btn_permission", "btn_drain", "input_email", "input_password", "btn_login", "btn_logout", "btn_open_web")) {
            assertTrue("레이아웃 id $id", layout.contains("@+id/$id"))
        }
    }

    @Test
    fun `파서 규칙이 원본과 같다`() {
        val parser = text("java/com/ledgermanager/ledger/core/CardAlert.kt")
        assertTrue("₩ 금액", parser.contains("[₩￦]"))
        assertTrue("일시불 결제 문구", parser.contains("(승인|결제|출금|사용|이용|충전|구매|일시불|할부)"))
        assertTrue("KB Pay", parser.contains("KB\\\\s*Pay"))
        assertTrue("하나Pay", parser.contains("하나\\\\s*Pay"))
        assertTrue("신한 SOL", parser.contains("신한\\\\s*SOL"))
        assertTrue("이용내역 안내 제외", parser.contains("이용\\\\s*내역"))
    }

    @Test
    fun `기존 앱과 다른 applicationId 이고 외부 라이브러리가 없다`() {
        val gradle = File("build.gradle.kts").let { if (it.exists()) it else File("../build.gradle.kts") }.readText()
        assertTrue("공존 applicationId", gradle.contains("applicationId = \"com.ledgermanager.ledger.collector\""))
        assertFalse("AndroidX/coroutines 의존 없음", gradle.contains("implementation(\"androidx."))
        assertFalse("coroutines 의존 없음", gradle.contains("kotlinx-coroutines"))
        assertTrue("테스트 JUnit 만", gradle.contains("testImplementation(\"junit:junit:"))
    }

    @Test
    fun `비밀 키를 하드코딩하지 않는다`() {
        val sync = text("java/com/ledgermanager/ledger/card/SyncConfig.kt")
        assertTrue("공개 publishable 키만", sync.contains("sb_publishable_"))
        assertFalse("service_role 키 없음", sync.contains("service_role"))
        assertFalse("JWT 비밀 키 없음", sync.contains("eyJhbGciOi"))
    }
}
