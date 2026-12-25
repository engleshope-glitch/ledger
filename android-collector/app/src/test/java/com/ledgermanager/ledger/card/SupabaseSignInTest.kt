package com.ledgermanager.ledger.card

import com.ledgermanager.ledger.core.json.Json
import com.ledgermanager.ledger.core.json.JsonValue
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * 수집기 적응 — 웹앱 `☁️ 클라우드 동기화` 와 같은 Supabase Auth 이메일·비밀번호 로그인.
 * 실제 로컬 HTTP 서버(TinyHttpServer)로 요청 모양과 응답 해석을 확인한다.
 */
class SupabaseSignInTest {

    private lateinit var server: TinyHttpServer

    @Before
    fun setUp() {
        server = TinyHttpServer()
    }

    @After
    fun tearDown() {
        server.stop()
    }

    private fun client(baseUrl: String = server.baseUrl, apiKey: String = "test_publishable_key") =
        SupabaseClient(HttpClient(connectTimeoutMs = 3_000, readTimeoutMs = 5_000), baseUrl, apiKey)

    @Test
    fun `이메일과 비밀번호를 비밀번호 로그인 경로로 보내고 세션을 만든다`() {
        server.route("/auth/v1/token") {
            TinyHttpServer.Response(
                200,
                """{"access_token":"at-new","refresh_token":"rt-new","expires_in":3600,""" +
                    """"user":{"id":"u-9","email":"me@example.com"}}""",
            )
        }
        server.start()

        val result = client().signInWithPassword(" me@example.com ", "secret")

        assertTrue("결과: $result", result is SupabaseClient.SignInResult.Ok)
        val ok = result as SupabaseClient.SignInResult.Ok
        assertEquals("at-new", ok.session.accessToken)
        assertEquals("rt-new", ok.session.refreshToken)
        assertEquals("u-9", ok.session.userId)
        assertEquals("me@example.com", ok.session.email)
        assertTrue(ok.session.isFresh())

        val req = server.requests.single()
        assertEquals("POST", req.method)
        assertTrue(req.path, req.path.contains("/auth/v1/token?grant_type=password"))
        assertEquals("test_publishable_key", req.headers["apikey"])
        val body = Json.parse(req.body) as JsonValue.Obj
        assertEquals("me@example.com", body.string("email"))
        assertEquals("secret", body.string("password"))
    }

    @Test
    fun `잘못된 비밀번호는 친절한 안내로`() {
        server.route("/auth/v1/token") {
            TinyHttpServer.Response(400, """{"code":"invalid_credentials","msg":"Invalid login credentials"}""")
        }
        server.start()

        val result = client().signInWithPassword("me@example.com", "wrong")

        assertTrue(result is SupabaseClient.SignInResult.Failed)
        assertEquals(
            "이메일 또는 비밀번호가 맞지 않아요",
            (result as SupabaseClient.SignInResult.Failed).message,
        )
    }

    @Test
    fun `이메일 인증 전 계정은 인증 안내로`() {
        server.route("/auth/v1/token") {
            TinyHttpServer.Response(400, """{"error_code":"email_not_confirmed","msg":"Email not confirmed"}""")
        }
        server.start()

        val result = client().signInWithPassword("me@example.com", "secret")

        assertTrue(result is SupabaseClient.SignInResult.Failed)
        assertTrue((result as SupabaseClient.SignInResult.Failed).message.contains("이메일 인증"))
    }

    @Test
    fun `서버 응답이 이상하면 실패로 알린다`() {
        server.route("/auth/v1/token") { TinyHttpServer.Response(200, "{}") }
        server.start()

        val result = client().signInWithPassword("me@example.com", "secret")

        assertTrue(result is SupabaseClient.SignInResult.Failed)
        assertTrue((result as SupabaseClient.SignInResult.Failed).message.contains("이해하지"))
    }

    @Test
    fun `인터넷이 없으면 연결 확인 안내로`() {
        val offline = SupabaseClient(
            HttpClient(connectTimeoutMs = 500, readTimeoutMs = 500),
            "http://127.0.0.1:1",
            "test_publishable_key",
        )
        val result = offline.signInWithPassword("me@example.com", "secret")
        assertTrue(result is SupabaseClient.SignInResult.Failed)
        assertTrue((result as SupabaseClient.SignInResult.Failed).message.contains("인터넷"))
    }
}
