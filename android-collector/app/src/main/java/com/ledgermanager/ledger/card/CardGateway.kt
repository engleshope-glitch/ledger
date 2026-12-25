package com.ledgermanager.ledger.card

import com.ledgermanager.ledger.core.CardNotificationInput
import com.ledgermanager.ledger.core.json.Json
import com.ledgermanager.ledger.data.AuthSession
import com.ledgermanager.ledger.data.QueuedCard

/**
 * 카드 알림 한 건을 로그인한 가계부(Supabase)로 보낸다.
 *
 * - 로그인 정보는 가계부 웹앱이 들고 있는 것을 그대로 넘겨받아 쓴다.
 * - 토큰이 없으면 서버에서 찾고, 정말 없으면 하나 만들어 둔다(웹앱의 '토큰 발급'과 같은 동작).
 * - 오프라인·일시 오류는 **대기열에 남겨 두고** 나중에 다시 보낸다(WorkManager 가 깨워 준다).
 * - 어떤 경우에도 예외를 위로 던지지 않는다(알림 서비스가 죽으면 자동 입력이 멈춘다).
 */
/** 카드 자동 입력에 필요한 저장소의 최소 모양(앱에서는 [com.ledgermanager.ledger.data.CardPrefs]). */
interface CardSettings {
    fun loadSession(): AuthSession?
    fun saveSession(session: AuthSession?)
    var webhookToken: String
}

/** 대기열까지 다루는 저장소 — 앱에서는 CardPrefs, 테스트에서는 가짜 저장소. */
interface CardQueueStore : CardSettings {
    fun loadQueue(): MutableList<QueuedCard>
    fun removeQueued(id: String)
    fun markQueuedAttempt(id: String)
    fun updateLog(id: String, status: String, message: String)
}

class CardGateway(
    private val prefs: CardSettings,
    private val client: SupabaseClient = SupabaseClient(),
) {

    sealed class SendResult {
        /** 서버에 넣었어요. 가계부를 열면 지출 내역으로 바뀝니다. */
        object Sent : SendResult()

        /** 지금은 못 보냈고 대기열에 남겨 뒀어요. */
        data class Waiting(val message: String) : SendResult()

        /** 로그인이 없거나 만료됐어요 — 가계부에서 다시 로그인해야 합니다. */
        data class NeedsLogin(val message: String) : SendResult()

        /** Supabase 쪽 준비(SQL)가 아직 안 됐어요. */
        data class SetupNeeded(val message: String) : SendResult()
    }

    /**
     * 수집기 적응 — 원본은 `suspend fun` + `withContext(Dispatchers.IO)` 였다.
     * 외부 라이브러리(coroutines) 없이 초경량으로 만들기 위해 **호출하는 쪽(알림 서비스의
     * 단일 스레드 실행기 · JobService 작업 스레드)에서 IO 스레드로 부르는 일반 함수**로 바꿨다.
     * 판단·재시도·토큰 규칙은 원본과 같다.
     */
    fun send(input: CardNotificationInput): SendResult {
        return try {
            sendBlocking(input)
        } catch (t: Throwable) {
            SendResult.Waiting("보내지 못했어요 · 잠시 뒤 다시 시도합니다")
        }
    }

    private fun sendBlocking(input: CardNotificationInput): SendResult {
        var session = prefs.loadSession()
            ?: return SendResult.NeedsLogin("가계부에 클라우드 로그인을 하면 카드 결제가 자동으로 기록돼요")

        if (!session.isFresh()) {
            val refreshed = refresh(session)
            session = refreshed ?: return SendResult.NeedsLogin("클라우드 로그인이 만료됐어요 · 가계부에서 다시 로그인해 주세요")
        }

        var token = prefs.webhookToken
        if (token.isEmpty()) {
            when (val result = client.fetchWebhookToken(session)) {
                is SupabaseClient.TokenResult.Found -> token = result.token
                is SupabaseClient.TokenResult.Failed -> return failure(result)
                SupabaseClient.TokenResult.None -> {
                    val created = SupabaseClient.newToken()
                    val res = client.createWebhookToken(session, created)
                    if (!res.ok) {
                        return when {
                            res.offline -> SendResult.Waiting("인터넷 연결을 기다리는 중이에요")
                            res.status == 401 || res.status == 403 -> SendResult.NeedsLogin("클라우드 로그인이 만료됐어요 · 가계부에서 다시 로그인해 주세요")
                            res.status == 404 || res.status == 400 -> SendResult.SetupNeeded("가계부 설정 › 카드 알림 자동 입력에서 Supabase SQL을 먼저 실행해 주세요")
                            else -> SendResult.Waiting("서버 응답 " + res.status + " · 잠시 뒤 다시 시도합니다")
                        }
                    }
                    token = created
                }
            }
            prefs.webhookToken = token
        }

        var res = client.ingest(token, input)
        if (res.ok && !isOkBody(res.body)) {
            // 토큰이 서버에서 지워졌거나 바뀐 경우 — 한 번만 새로 받아 다시 시도한다.
            prefs.webhookToken = ""
            val retryToken = obtainToken(session) ?: return SendResult.SetupNeeded("개인 토큰을 새로 만들지 못했어요 · 가계부 설정에서 토큰을 발급해 주세요")
            res = client.ingest(retryToken, input)
            if (!res.ok || !isOkBody(res.body)) {
                return SendResult.SetupNeeded("개인 토큰을 확인해 주세요 · 가계부 설정 › 카드 알림 자동 입력")
            }
        }

        return when {
            res.offline -> SendResult.Waiting("인터넷 연결을 기다리는 중이에요")
            res.status == 401 || res.status == 403 ->
                SendResult.NeedsLogin("클라우드 로그인이 만료됐어요 · 가계부에서 다시 로그인해 주세요")
            res.status == 404 || res.status == 400 ->
                SendResult.SetupNeeded("가계부 설정 › 카드 알림 자동 입력에서 Supabase SQL을 먼저 실행해 주세요")
            res.ok && isOkBody(res.body) -> SendResult.Sent
            res.ok -> SendResult.SetupNeeded("개인 토큰이 맞지 않아요 · 가계부 설정에서 토큰을 다시 발급해 주세요")
            else -> SendResult.Waiting("서버 응답 " + res.status + " · 잠시 뒤 다시 시도합니다")
        }
    }

    /** 토큰을 서버에서 찾거나 새로 만든다. 이미 있는데 값이 비었을 때 쓰는 보조 경로. */
    private fun obtainToken(session: AuthSession): String? {
        when (val result = client.fetchWebhookToken(session)) {
            is SupabaseClient.TokenResult.Found -> {
                prefs.webhookToken = result.token
                return result.token
            }
            is SupabaseClient.TokenResult.Failed -> return null
            SupabaseClient.TokenResult.None -> {
                val created = SupabaseClient.newToken()
                val res = client.createWebhookToken(session, created)
                if (!res.ok) return null
                prefs.webhookToken = created
                return created
            }
        }
    }

    private fun failure(result: SupabaseClient.TokenResult.Failed): SendResult = when {
        result.needsLogin -> SendResult.NeedsLogin("클라우드 로그인이 만료됐어요 · 가계부에서 다시 로그인해 주세요")
        result.missingTable -> SendResult.SetupNeeded("가계부 설정 › 카드 알림 자동 입력에서 Supabase SQL을 먼저 실행해 주세요")
        result.offline -> SendResult.Waiting("인터넷 연결을 기다리는 중이에요")
        else -> SendResult.Waiting(result.reason + " · 잠시 뒤 다시 시도합니다")
    }

    private fun refresh(session: AuthSession): AuthSession? {
        if (session.refreshToken.isEmpty()) return null
        val res = client.refreshSession(session)
        if (!res.ok) return null
        val next = AuthSession.fromAuthResponse(res.body, session) ?: return null
        prefs.saveSession(next)
        return next
    }

    /** RPC 응답이 `{"ok":true}` 인지. (함수가 실패를 200 + ok:false 로 돌려주기도 한다) */
    private fun isOkBody(body: String): Boolean {
        return try {
            val obj = Json.parseObjectOrNull(body) ?: return false
            (obj["ok"] as? com.ledgermanager.ledger.core.json.JsonValue.Bool)?.value == true
        } catch (e: Exception) {
            false
        }
    }

    /** 대기열에 남아 있는 알림을 순서대로 다시 보낸다. 보낸 건수를 돌려준다. (작업 스레드에서 호출) */
    fun drainQueue(prefs: CardQueueStore): Int {
        var sent = 0
        val queue = prefs.loadQueue()
        for (item in queue) {
            val input = CardNotificationInput(item.app, item.title, item.body, item.postedAtMillis)
            val result = try {
                sendBlocking(input)
            } catch (t: Throwable) {
                SendResult.Waiting("보내지 못했어요")
            }
            when (result) {
                is SendResult.Sent -> {
                    prefs.removeQueued(item.id)
                    prefs.updateLog(item.id, "sent", "가계부에 기록했어요")
                    sent++
                }
                is SendResult.NeedsLogin -> {
                    prefs.updateLog(item.id, "waiting", "클라우드 로그인을 기다리는 중")
                    break
                }
                is SendResult.SetupNeeded -> {
                    prefs.updateLog(item.id, "waiting", result.message)
                    break
                }
                is SendResult.Waiting -> {
                    prefs.markQueuedAttempt(item.id)
                    prefs.updateLog(item.id, "waiting", result.message)
                }
            }
        }
        return sent
    }

}
