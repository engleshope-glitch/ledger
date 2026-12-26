package com.ledgermanager.ledger.card

import android.app.Notification
import android.content.pm.PackageManager
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log
import com.ledgermanager.ledger.core.CardAlert
import com.ledgermanager.ledger.core.CardAlertParser
import com.ledgermanager.ledger.core.CardKind
import com.ledgermanager.ledger.core.CardNotificationInput
import com.ledgermanager.ledger.data.CardLogEntry
import com.ledgermanager.ledger.data.CardPrefs
import com.ledgermanager.ledger.data.QueuedCard
import com.ledgermanager.ledger.work.CardDrainScheduler
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * 카드사 앱 알림을 엿들어(NotificationListenerService) 결제만 골라 가계부로 보낸다.
 *
 * MacroDroid 로 만들던 매크로를 앱 안으로 옮긴 것이다.
 *  - 앱 이름·제목·본문에서 카드사/결제 문구를 찾아 결제 알림만 처리한다.
 *  - 취소·거절·입금·광고는 넣지 않고, 같은 날짜·같은 금액이 3분 안에 두 번 오면 1건만 넣는다.
 *  - 보낸 원문은 웹앱이 쓰던 `ingest_card_notification` RPC 로 들어가고,
 *    가계부가 열릴 때(`ledger_inbox` 폴링) 지출 내역으로 자동 변환된다.
 *  - 인터넷이 없거나 로그인이 없으면 기기에 쌓아 두었다가 나중에 다시 보낸다.
 */
class CardNotificationListenerService : NotificationListenerService() {

    /** 전송은 한 건씩 순서대로 — 원본의 CoroutineScope(Dispatchers.IO) 대신 외부 라이브러리 없는 단일 스레드 실행기. */
    private val worker: ExecutorService = Executors.newSingleThreadExecutor()
    private val prefs by lazy { CardPrefs(this) }
    private val gateway by lazy { CardGateway(prefs) }

    override fun onListenerConnected() {
        super.onListenerConnected()
        connected = true
    }

    override fun onListenerDisconnected() {
        connected = false
        super.onListenerDisconnected()
    }

    override fun onDestroy() {
        connected = false
        worker.shutdownNow()
        super.onDestroy()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val posted = sbn ?: return
        lastPostedAt = System.currentTimeMillis()
        try {
            handle(posted)
        } catch (t: Throwable) {
            // 알림 하나 때문에 서비스가 죽으면 자동 입력이 통째로 멈춘다 — 조용히 넘어간다.
            Log.w(TAG, "카드 알림 처리 중 문제가 생겼어요", t)
        }
    }

    private fun handle(sbn: StatusBarNotification) {
        if (!prefs.enabled) return
        if (sbn.packageName == packageName) return
        if (sbn.isOngoing) return
        val notification: Notification = sbn.notification ?: return
        if (notification.flags and Notification.FLAG_GROUP_SUMMARY != 0) return

        val extras = notification.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty().trim()
        // 카드 앱에 따라 본문이 잘린 EXTRA_TEXT 에 요약만 오고 전체 문구는 EXTRA_BIG_TEXT·줄 목록에 있다.
        val text = CardAlertParser.notificationText(
            text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString(),
            bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString(),
            summaryText = extras.getCharSequence(Notification.EXTRA_SUMMARY_TEXT)?.toString(),
            subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString(),
            lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)?.map { it.toString() },
        )
        if (title.isEmpty() && text.isEmpty()) return

        val appLabel = appLabel(sbn.packageName)
        if (!CardAlertParser.isCardSource(appLabel, sbn.packageName, title, text)) return

        val input = CardNotificationInput(appLabel, title, text, sbn.postTime)
        val alert = CardAlertParser.parse(input)

        if (!alert.ok) {
            val reason = when (alert.kind) {
                CardKind.CANCEL -> "취소·환불 알림이라 넣지 않아요"
                CardKind.DECLINED -> "승인 거절 알림이라 넣지 않아요"
                CardKind.INCOME -> "입금 알림이라 넣지 않아요"
                CardKind.NOTICE -> "결제 알림이 아니라 넣지 않아요"
                else -> alert.reason.ifEmpty { "결제 알림이 아니라 넣지 않아요" }
            }
            prefs.addLog(
                CardLogEntry(
                    id = prefs.newId(),
                    atMillis = System.currentTimeMillis(),
                    app = appLabel,
                    label = alert.merchant.ifEmpty { title }.take(40),
                    amount = alert.amount,
                    status = "skipped",
                    message = reason,
                ),
            )
            return
        }

        if (CardAlertParser.isDuplicate(alert, prefs.loadRecent())) {
            prefs.addLog(
                CardLogEntry(
                    id = prefs.newId(),
                    atMillis = System.currentTimeMillis(),
                    app = appLabel,
                    label = alert.merchant.ifEmpty { title }.take(40),
                    amount = alert.amount,
                    status = "skipped",
                    message = "중복 알림이라 한 번만 넣어요",
                ),
            )
            return
        }

        val id = prefs.newId()
        prefs.enqueue(QueuedCard(id, appLabel, title, text, sbn.postTime))
        prefs.addRecent(alert.signature())
        prefs.addLog(
            CardLogEntry(
                id = id,
                atMillis = System.currentTimeMillis(),
                app = appLabel,
                label = alert.merchant.ifEmpty { title }.take(40),
                amount = alert.amount,
                status = "waiting",
                message = "보내는 중…",
            ),
        )

        worker.execute {
            when (val result = gateway.send(input)) {
                is CardGateway.SendResult.Sent -> {
                    prefs.removeQueued(id)
                    prefs.updateLog(id, "sent", "가계부에 기록했어요")
                    prefs.lastNotice = "최근 결제 " + won(alert.amount) + "원을 자동 기록했어요"
                    CardUiNotifier.notifyRecorded()
                }
                is CardGateway.SendResult.NeedsLogin -> {
                    prefs.updateLog(id, "waiting", result.message)
                    prefs.lastNotice = result.message
                }
                is CardGateway.SendResult.SetupNeeded -> {
                    prefs.updateLog(id, "waiting", result.message)
                    prefs.lastNotice = result.message
                }
                is CardGateway.SendResult.Waiting -> {
                    prefs.updateLog(id, "waiting", result.message)
                    prefs.lastNotice = result.message
                    CardDrainScheduler.schedule(this@CardNotificationListenerService)
                }
            }
        }
    }

    private fun appLabel(pkg: String): String {
        return try {
            val info = packageManager.getApplicationInfo(pkg, 0)
            packageManager.getApplicationLabel(info).toString()
        } catch (e: PackageManager.NameNotFoundException) {
            pkg
        }
    }

    private fun won(amount: Long): String = "%,d".format(amount)

    companion object {
        private const val TAG = "CardAlertService"

        /** 알림 서비스가 시스템에 연결돼 있는지 — 설정 화면 진단 표시용. */
        @Volatile
        var connected: Boolean = false
            private set

        /** 마지막으로 아무 알림이든 받은 시각(내용은 남기지 않는다) — 설정 화면 진단 표시용. */
        @Volatile
        var lastPostedAt: Long = 0L
            private set

        /** 알림 접근 권한이 켜져 있는지(설정 화면에서도 같은 방법으로 확인한다). */
        fun isNotificationAccessEnabled(context: android.content.Context): Boolean {
            val flat = android.provider.Settings.Secure.getString(
                context.contentResolver,
                "enabled_notification_listeners",
            ) ?: return false
            // 값은 "패키지/클래스:패키지/클래스" 형태이고 클래스는 짧게 적히기도 한다.
            // 패키지만 맞으면 이 앱의 리스너가 켜진 것으로 본다.
            return flat.split(":").any { entry ->
                val component = android.content.ComponentName.unflattenFromString(entry)
                component?.packageName == context.packageName
            }
        }
    }
}
