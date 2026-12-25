package com.ledgermanager.ledger.card

import com.ledgermanager.ledger.core.CardNotificationInput
import com.ledgermanager.ledger.core.json.Json
import com.ledgermanager.ledger.core.json.JsonValue
import com.ledgermanager.ledger.data.AuthSession
import java.net.URLEncoder
import java.security.SecureRandom

/**
 * Supabase REST 호출 묶음. 웹앱이 쓰는 표·함수와 **같은 것**만 쓴다.
 *
 *   1) 로그인 연장: /auth/v1/token?grant_type=refresh_token
 *   2) 개인 웹훅 토큰:  /rest/v1/ledger_webhook_tokens (없으면 하나 만든다)
 *   3) 알림 넣기:       /rest/v1/rpc/ingest_card_notification
 *
 * 3번은 웹앱이 MacroDroid 대신 쓰던 바로 그 함수다. 여기에 넣으면 가계부가 열릴 때
 * (`ledger_inbox` 폴링) 지출 내역으로 자동 변환되므로, 앱이 따로 장부 JSON 을 고치지 않아도 된다.
 */
class SupabaseClient(
    private val http: HttpClient = HttpClient(),
    private val baseUrl: String = SyncConfig.URL,
    private val apiKey: String = SyncConfig.KEY,
) {

    sealed class TokenResult {
        data class Found(val token: String) : TokenResult()
        object None : TokenResult()
        data class Failed(val reason: String, val offline: Boolean = false, val needsLogin: Boolean = false, val missingTable: Boolean = false) : TokenResult()
    }

    private fun headers(token: String? = null, extra: Map<String, String> = emptyMap()): Map<String, String> {
        val h = LinkedHashMap<String, String>()
        h["apikey"] = apiKey
        h["Accept"] = "application/json"
        h["Authorization"] = "Bearer " + (token ?: apiKey)
        h.putAll(extra)
        return h
    }

    fun refreshSession(session: AuthSession): HttpClient.Result {
        val body = JsonValue.Obj.of("refresh_token" to JsonValue.Str(session.refreshToken))
        return http.post(baseUrl + SyncConfig.AUTH_REFRESH, headers(), Json.encode(body))
    }

    /**
     * 저장된 개인 토큰을 가져온다. 표가 아직 없으면(404/400) [TokenResult.Failed.missingTable].
     * 토큰이 없으면 [TokenResult.None] — 이때는 새로 만들어 쓴다.
     */
    fun fetchWebhookToken(session: AuthSession): TokenResult {
        if (session.userId.isEmpty()) return TokenResult.None
        val uid = URLEncoder.encode(session.userId, "UTF-8")
        val url = baseUrl + SyncConfig.TABLE_TOKENS + "?user_id=eq." + uid + "&select=token&limit=1"
        val res = http.get(url, headers(session.accessToken))
        if (res.offline) return TokenResult.Failed("인터넷 연결을 확인해 주세요", offline = true)
        if (res.status == 401 || res.status == 403) {
            return TokenResult.Failed("클라우드 로그인이 만료됐어요", needsLogin = true)
        }
        if (res.status == 404 || res.status == 400) {
            return TokenResult.Failed("Supabase에 카드 알림 표가 없어요", missingTable = true)
        }
        if (!res.ok) return TokenResult.Failed("서버 응답 " + res.status)
        val arr = try {
            Json.parse(res.body) as? JsonValue.Arr
        } catch (e: Exception) {
            null
        } ?: return TokenResult.Failed("서버 응답을 이해하지 못했어요")
        val token = (arr.items.firstOrNull() as? JsonValue.Obj)?.string("token").orEmpty()
        return if (token.isNotEmpty()) TokenResult.Found(token) else TokenResult.None
    }

    fun createWebhookToken(session: AuthSession, token: String): HttpClient.Result {
        val body = JsonValue.Obj.of(
            "user_id" to JsonValue.Str(session.userId),
            "token" to JsonValue.Str(token),
        )
        return http.post(
            baseUrl + SyncConfig.TABLE_TOKENS + "?on_conflict=user_id",
            headers(
                session.accessToken,
                mapOf("Prefer" to "resolution=merge-duplicates,return=representation"),
            ),
            Json.encode(body),
        )
    }

    fun ingest(token: String, input: CardNotificationInput): HttpClient.Result {
        val body = JsonValue.Obj.of(
            "p_token" to JsonValue.Str(token),
            "p_app" to JsonValue.Str(input.appLabel.take(120)),
            "p_title" to JsonValue.Str(input.title.take(300)),
            "p_body" to JsonValue.Str(input.body.take(2000)),
        )
        return http.post(baseUrl + SyncConfig.RPC_INGEST, headers(), Json.encode(body))
    }

    /* ---------------- 수집기 적응 — 이메일·비밀번호 로그인 ---------------- */

    sealed class SignInResult {
        data class Ok(val session: AuthSession) : SignInResult()
        data class Failed(val message: String) : SignInResult()
    }

    /**
     * 웹앱 `☁️ 클라우드 동기화` 의 이메일 로그인과 **같은 계정·같은 토큰 모양**으로 로그인한다.
     * 응답은 [AuthSession.fromAuthResponse] 로 풀어 원본 앱·웹앱이 쓰던 세션과 같은 모양이 된다.
     * 비밀번호는 저장하지 않는다(호출하는 화면은 로그인 성공 후 입력칸을 비운다).
     */
    fun signInWithPassword(email: String, password: String): SignInResult {
        val body = JsonValue.Obj.of(
            "email" to JsonValue.Str(email.trim()),
            "password" to JsonValue.Str(password),
        )
        val res = http.post(baseUrl + SyncConfig.AUTH_PASSWORD, headers(), Json.encode(body))
        if (res.offline) return SignInResult.Failed("인터넷 연결을 확인해 주세요")
        if (!res.ok) return SignInResult.Failed(signInErrorMessage(res.body, res.status))
        val session = AuthSession.fromAuthResponse(res.body)
            ?: return SignInResult.Failed("로그인 응답을 이해하지 못했어요")
        return SignInResult.Ok(session)
    }

    private fun signInErrorMessage(body: String, status: Int): String {
        val obj = try {
            Json.parseObjectOrNull(body)
        } catch (e: Exception) {
            null
        }
        val code = obj?.string("error_code").orEmpty()
        val msg = obj?.string("error_description").orEmpty()
            .ifEmpty { obj?.string("msg").orEmpty() }
            .ifEmpty { obj?.string("error").orEmpty() }
        val all = (code + " " + msg).lowercase()
        return when {
            all.contains("email_not_confirmed") || all.contains("email not confirmed") ->
                "이메일 인증을 먼저 마쳐 주세요 · 가입한 메일함을 확인해 주세요"
            all.contains("invalid_credentials") || all.contains("invalid login credentials") || all.contains("invalid_grant") ->
                "이메일 또는 비밀번호가 맞지 않아요"
            status == 429 || all.contains("rate") -> "잠시 뒤 다시 시도해 주세요"
            msg.isNotEmpty() -> msg
            status == 400 || status == 401 -> "이메일 또는 비밀번호가 맞지 않아요"
            else -> "로그인하지 못했어요 (서버 응답 " + status + ")"
        }
    }

    companion object {
        private val RANDOM = SecureRandom()

        /** 웹앱과 같은 모양의 개인 토큰 — `lk_` + 24자리 16진수. */
        fun newToken(): String {
            val bytes = ByteArray(12)
            RANDOM.nextBytes(bytes)
            val hex = bytes.joinToString("") { "%02x".format(it) }
            return "lk_" + hex
        }
    }
}
