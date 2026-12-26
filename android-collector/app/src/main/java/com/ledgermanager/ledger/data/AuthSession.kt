package com.ledgermanager.ledger.data

import com.ledgermanager.ledger.core.json.Json
import com.ledgermanager.ledger.core.json.JsonValue

/**
 * 가계부 웹앱이 `localStorage` 에 들고 있는 로그인 정보와 같은 모양.
 *
 * 웹앱(`jinhyun.ledger.auth.v1`)을 그대로 읽어 오므로, 앱에서 따로 로그인하지 않아도
 * 가계부에 이미 로그인해 두었다면 카드 알림을 그 계정으로 보낼 수 있다.
 */
data class AuthSession(
    val accessToken: String,
    val refreshToken: String,
    val userId: String,
    val email: String,
    val expiresAtMillis: Long,
) {
    fun isFresh(now: Long = System.currentTimeMillis()): Boolean =
        accessToken.isNotEmpty() && expiresAtMillis - now > 60_000L

    fun toJson(): String {
        val o = JsonValue.Obj()
        o.put("access_token", JsonValue.Str(accessToken))
        o.put("refresh_token", JsonValue.Str(refreshToken))
        o.put("user_id", JsonValue.Str(userId))
        o.put("email", JsonValue.Str(email))
        o.put("expires_at", JsonValue.Num(expiresAtMillis.toString()))
        return Json.encode(o)
    }

    companion object {
        fun fromJson(text: String?): AuthSession? {
            val obj = Json.parseObjectOrNull(text) ?: return null
            val access = obj.string("access_token").orEmpty()
            if (access.isEmpty()) return null
            return AuthSession(
                accessToken = access,
                refreshToken = obj.string("refresh_token").orEmpty(),
                userId = obj.string("user_id").orEmpty(),
                email = obj.string("email").orEmpty(),
                expiresAtMillis = (obj["expires_at"] as? JsonValue.Num)?.long ?: 0L,
            )
        }

        /** `/auth/v1/token` 응답(또는 로그인 응답)에서 세션을 만든다. 웹앱 `authSessionFrom` 과 같은 규칙. */
        fun fromAuthResponse(body: String, previous: AuthSession? = null): AuthSession? {
            val obj = Json.parseObjectOrNull(body) ?: return null
            val access = obj.string("access_token").orEmpty()
            if (access.isEmpty()) return null
            val expiresIn = (obj["expires_in"] as? JsonValue.Num)?.long ?: 0L
            val expiresAtSec = (obj["expires_at"] as? JsonValue.Num)?.long ?: 0L
            val expiresAtMs = when {
                expiresAtSec > 0 -> expiresAtSec * 1000L
                expiresIn > 0 -> System.currentTimeMillis() + expiresIn * 1000L
                else -> System.currentTimeMillis() + 3_300_000L
            }
            val user = obj.obj("user")
            return AuthSession(
                accessToken = access,
                refreshToken = obj.string("refresh_token") ?: previous?.refreshToken.orEmpty(),
                userId = user?.string("id") ?: previous?.userId.orEmpty(),
                email = user?.string("email") ?: previous?.email.orEmpty(),
                expiresAtMillis = expiresAtMs,
            )
        }
    }
}
