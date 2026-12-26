package com.ledgermanager.ledger.core

import com.ledgermanager.ledger.data.AuthSession
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 가계부 웹앱(localStorage)의 로그인 정보를 그대로 읽고, 만료를 연장할 때의 규칙. */
class AuthSessionTest {

    @Test
    fun `웹앱이 저장한 모양을 읽는다`() {
        val json = """
            {"access_token":"at","refresh_token":"rt","user_id":"u-1","email":"me@example.com",
             "token_type":"bearer","expires_at":1900000000000,"last_synced_at":null}
        """.trimIndent()
        val session = AuthSession.fromJson(json)!!
        assertEquals("at", session.accessToken)
        assertEquals("rt", session.refreshToken)
        assertEquals("u-1", session.userId)
        assertEquals("me@example.com", session.email)
        assertEquals(1_900_000_000_000L, session.expiresAtMillis)
    }

    @Test
    fun `토큰이 없으면 세션이 아니다`() {
        assertNull(AuthSession.fromJson(null))
        assertNull(AuthSession.fromJson(""))
        assertNull(AuthSession.fromJson("{}"))
        assertNull(AuthSession.fromJson("not json"))
        assertNull(AuthSession.fromJson("{\"refresh_token\":\"rt\"}"))
    }

    @Test
    fun `로그인 응답에서 세션을 만든다 - expires_in`() {
        val before = System.currentTimeMillis()
        val body = """
            {"access_token":"new","refresh_token":"new-rt","expires_in":3600,
             "user":{"id":"u-2","email":"a@b.c"}}
        """.trimIndent()
        val session = AuthSession.fromAuthResponse(body)!!
        assertEquals("new", session.accessToken)
        assertEquals("new-rt", session.refreshToken)
        assertEquals("u-2", session.userId)
        assertTrue(session.expiresAtMillis >= before + 3_500_000L)
    }

    @Test
    fun `응답에 refresh_token 이 없으면 이전 값을 지킨다`() {
        val previous = AuthSession("old", "keep-me", "u-3", "a@b.c", 0L)
        val session = AuthSession.fromAuthResponse("{\"access_token\":\"new\",\"expires_in\":60}", previous)!!
        assertEquals("keep-me", session.refreshToken)
        assertEquals("u-3", session.userId)
    }

    @Test
    fun `만료 1분 전부터는 새로 받아야 한다`() {
        val now = System.currentTimeMillis()
        assertTrue(AuthSession("at", "rt", "u", "e", now + 120_000L).isFresh(now))
        assertFalse(AuthSession("at", "rt", "u", "e", now + 30_000L).isFresh(now))
        assertFalse(AuthSession("", "rt", "u", "e", now + 600_000L).isFresh(now))
    }
}
