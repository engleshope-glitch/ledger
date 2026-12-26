package com.ledgermanager.ledger.work

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import com.ledgermanager.ledger.card.CardGateway
import com.ledgermanager.ledger.data.CardPrefs

/**
 * 인터넷이 없거나 로그인이 잠시 끊겨 못 보낸 카드 알림을 다시 보낸다.
 *
 * 수집기 적응 — 원본 앱은 WorkManager(`CoroutineWorker`)를 썼지만, 이 초경량 앱은
 * **외부 라이브러리 없이 Android 프레임워크 `JobScheduler`** 로 같은 일을 한다.
 *  - 네트워크가 연결되면 한 번 실행하고, 실패하면 점점 간격을 늘려 다시 시도한다(2분 → 지수 백오프).
 *  - 대기열이 비거나, 성공했거나, 최대 시도 횟수([DrainPolicy.MAX_ATTEMPTS])를 넘기면 멈춘다.
 *  - [CardDrainScheduler.schedule] 의 이름·호출 모양은 원본과 같아서 [com.ledgermanager.ledger.card.CardNotificationListenerService] 는
 *    한 줄도 고치지 않고 그대로 쓴다.
 */
class CardDrainWorker : JobService() {

    @Volatile
    private var running: Thread? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val prefs = CardPrefs(applicationContext)
        if (!prefs.enabled) return false
        val queue = prefs.loadQueue()
        if (queue.isEmpty()) return false
        val thread = Thread {
            var sent = 0
            try {
                sent = CardGateway(prefs).drainQueue(prefs)
            } catch (t: Throwable) {
                0
            }
            val rest = prefs.loadQueue()
            val maxAttempts = rest.maxOfOrNull { it.attempts } ?: 0
            val retry = DrainPolicy.shouldRetry(rest.size, sent, maxAttempts)
            jobFinished(params, retry)
        }
        running = thread
        thread.start()
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        running?.interrupt()
        running = null
        // 네트워크 연결이 다시 오면 이어서 보내도록 다시 예약한다.
        return true
    }
}

/** 다시 시도할지 판단하는 순수 규칙(단위 테스트로 고정). */
object DrainPolicy {
    const val MAX_ATTEMPTS = 8

    fun shouldRetry(remaining: Int, sent: Int, maxAttempts: Int): Boolean =
        remaining > 0 && sent == 0 && maxAttempts < MAX_ATTEMPTS
}

object CardDrainScheduler {

    private const val JOB_ID = 7401
    private const val BACKOFF_MS = 2L * 60L * 1000L

    /** 대기열이 남았을 때 한 번 예약한다(이미 예약돼 있으면 그대로 둔다). */
    fun schedule(context: Context) {
        try {
            val app = context.applicationContext
            val scheduler = app.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler ?: return
            if (scheduler.getPendingJob(JOB_ID) != null) return
            val info = JobInfo.Builder(JOB_ID, ComponentName(app, CardDrainWorker::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setBackoffCriteria(BACKOFF_MS, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .build()
            scheduler.schedule(info)
        } catch (t: Throwable) {
            // 예약 실패가 알림 처리나 앱 시작을 막지 않는다. 다음 알림·앱 열기 때 다시 시도한다.
        }
    }
}
