package com.ledgermanager.ledger.card

import com.ledgermanager.ledger.core.CardNotificationInput
import com.ledgermanager.ledger.core.json.Json
import com.ledgermanager.ledger.core.json.JsonValue
import com.ledgermanager.ledger.data.AuthSession
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

/**
 * Supabase 로 보내는 경로를 **실제 소켓**으로 확인한다.
 * (테스트용 로컬 HTTP 서버가 Supabase REST 를 흉내 내고, 앱과 같은 HttpClient 가 붙는다)
 *
 * 확인하는 것: 로그인 연장, 개인 토큰 조회/발급, RPC 본문·헤더, 토큰이 바뀌었을 때 재시도,
 * 표가 없을 때(404) 안내, 로그인 없음, 오프라인.
 */
class CardGatewayTest {

    private class FakeSettings(var session: AuthSession?) : CardSettings {
        override var webhookToken: String = ""
        override fun loadSession(): AuthSession? = session
        override fun saveSession(session: AuthSession?) {
            this.session = session
        }
    }

    private lateinit var server: TinyHttpServer
    private val tokenFetches = AtomicInteger(0)

    @Before
    fun setUp() {
        server = TinyHttpServer()
    }

    @After
    fun tearDown() {
        server.stop()
    }

    private fun freshSession(access: String = "access-1", refresh: String = "refresh-1") = AuthSession(
        accessToken = access,
        refreshToken = refresh,
        userId = "11111111-2222-3333-4444-555555555555",
        email = "me@example.com",
        expiresAtMillis = System.currentTimeMillis() + 3_600_000L,
    )

    private fun expiredSession() = AuthSession(
        accessToken = "access-old",
        refreshToken = "refresh-1",
        userId = "11111111-2222-3333-4444-555555555555",
        email = "me@example.com",
        expiresAtMillis = System.currentTimeMillis() - 10_000L,
    )

    private val input = CardNotificationInput(
        appLabel = "현대카드",
        title = "현대카드",
        body = "[현대카드] 12/02 15:20 스타벅스 강남점 12,500원 일시불 승인",
        postedAtMillis = 1_767_054_000_000L,
    )

    private fun gateway(settings: FakeSettings): CardGateway {
        val client = SupabaseClient(
            http = HttpClient(connectTimeoutMs = 3_000, readTimeoutMs = 5_000),
            baseUrl = server.baseUrl,
            apiKey = "test_key",
        )
        return CardGateway(settings, client)
    }

    private fun bodyOf(body: String): JsonValue.Obj = Json.parse(body) as JsonValue.Obj

    @Test
    fun `기존 토큰으로 RPC 에 알림을 넣는다 - 본문과 헤더`() {
        server.route("/rest/v1/ledger_webhook_tokens") { TinyHttpServer.Response(200, "[{\"token\":\"lk_existing\"}]") }
        server.route("/rest/v1/rpc/ingest_card_notification") { TinyHttpServer.Response(200, "{\"ok\":true}") }
        server.start()

        val settings = FakeSettings(freshSession())
        val result = gateway(settings).send(input)

        assertTrue("결과: $result", result is CardGateway.SendResult.Sent)
        assertEquals("lk_existing", settings.webhookToken)

        val rpc = server.requests.first { it.path.contains("ingest_card_notification") }
        assertEquals("POST", rpc.method)
        assertEquals("test_key", rpc.headers["apikey"])
        // RPC 는 웹앱과 마찬가지로 공개 키(anon)로 부르고, 권한은 p_token 이 정한다.
        assertEquals("Bearer test_key", rpc.headers["authorization"])
        val body = bodyOf(rpc.body)
        assertEquals("lk_existing", body.string("p_token"))
        assertEquals("현대카드", body.string("p_app"))
        assertEquals("[현대카드] 12/02 15:20 스타벅스 강남점 12,500원 일시불 승인", body.string("p_body"))
    }

    @Test
    fun `토큰이 없으면 서버에서 찾는다`() {
        server.route("/rest/v1/ledger_webhook_tokens") { req ->
            if (req.method == "GET") TinyHttpServer.Response(200, "[{\"token\":\"lk_server\"}]")
            else TinyHttpServer.Response(201, "[]")
        }
        server.route("/rest/v1/rpc/ingest_card_notification") { TinyHttpServer.Response(200, "{\"ok\":true}") }
        server.start()

        val settings = FakeSettings(freshSession())
        val result = gateway(settings).send(input)

        assertTrue(result is CardGateway.SendResult.Sent)
        assertEquals("lk_server", settings.webhookToken)
        assertTrue(server.requests.none { it.method == "POST" && it.path.contains("ledger_webhook_tokens") })
    }

    @Test
    fun `토큰이 정말 없으면 새로 발급한다`() {
        server.route("/rest/v1/ledger_webhook_tokens") { req ->
            if (req.method == "GET") TinyHttpServer.Response(200, "[]") else TinyHttpServer.Response(201, "[]")
        }
        server.route("/rest/v1/rpc/ingest_card_notification") { TinyHttpServer.Response(200, "{\"ok\":true}") }
        server.start()

        val settings = FakeSettings(freshSession())
        val result = gateway(settings).send(input)

        assertTrue(result is CardGateway.SendResult.Sent)
        val create = server.requests.first { it.method == "POST" && it.path.contains("ledger_webhook_tokens") }
        assertTrue(create.path.contains("on_conflict=user_id"))
        assertTrue(create.headers["prefer"].orEmpty().contains("merge-duplicates"))
        val body = bodyOf(create.body)
        assertEquals("11111111-2222-3333-4444-555555555555", body.string("user_id"))
        assertTrue(Regex("^lk_[0-9a-f]{24}$").matches(body.string("token").orEmpty()))
        assertEquals(body.string("token"), settings.webhookToken)
    }

    @Test
    fun `만료된 로그인은 refresh_token 으로 연장한다`() {
        server.route("/auth/v1/token") {
            TinyHttpServer.Response(
                200,
                "{\"access_token\":\"access-new\",\"refresh_token\":\"refresh-new\",\"expires_in\":3600," +
                    "\"user\":{\"id\":\"11111111-2222-3333-4444-555555555555\",\"email\":\"me@example.com\"}}",
            )
        }
        server.route("/rest/v1/ledger_webhook_tokens") { TinyHttpServer.Response(200, "[{\"token\":\"lk_existing\"}]") }
        server.route("/rest/v1/rpc/ingest_card_notification") { TinyHttpServer.Response(200, "{\"ok\":true}") }
        server.start()

        val settings = FakeSettings(expiredSession())
        val result = gateway(settings).send(input)

        assertTrue(result is CardGateway.SendResult.Sent)
        val refresh = server.requests.first { it.path.contains("/auth/v1/token") }
        assertEquals("refresh-1", bodyOf(refresh.body).string("refresh_token"))
        assertEquals("access-new", settings.session?.accessToken)
        assertEquals("refresh-new", settings.session?.refreshToken)
        val tokenFetch = server.requests.first { it.method == "GET" && it.path.contains("ledger_webhook_tokens") }
        assertEquals("Bearer access-new", tokenFetch.headers["authorization"])
    }

    @Test
    fun `서버가 토큰을 바꿨으면 한 번만 다시 받아 보낸다`() {
        server.route("/rest/v1/ledger_webhook_tokens") {
            val n = tokenFetches.incrementAndGet()
            TinyHttpServer.Response(200, if (n == 1) "[{\"token\":\"lk_old\"}]" else "[{\"token\":\"lk_new\"}]")
        }
        server.route("/rest/v1/rpc/ingest_card_notification") { req ->
            val token = bodyOf(req.body).string("p_token")
            if (token == "lk_old") TinyHttpServer.Response(200, "{\"ok\":false,\"error\":\"invalid_token\"}")
            else TinyHttpServer.Response(200, "{\"ok\":true}")
        }
        server.start()

        val settings = FakeSettings(freshSession())
        val result = gateway(settings).send(input)

        assertTrue("결과: $result", result is CardGateway.SendResult.Sent)
        assertEquals(2, server.requests.count { it.path.contains("ingest_card_notification") })
        assertEquals("lk_new", settings.webhookToken)
    }

    @Test
    fun `표가 없으면 SQL 실행을 안내한다`() {
        server.route("/rest/v1/ledger_webhook_tokens") {
            TinyHttpServer.Response(404, "{\"code\":\"42P01\",\"message\":\"relation does not exist\"}")
        }
        server.start()

        val settings = FakeSettings(freshSession())
        val result = gateway(settings).send(input)
        assertTrue(result is CardGateway.SendResult.SetupNeeded)
        assertTrue((result as CardGateway.SendResult.SetupNeeded).message.contains("SQL"))
    }

    @Test
    fun `로그인이 없으면 NeedsLogin`() {
        server.start()
        val settings = FakeSettings(null)
        val result = gateway(settings).send(input)
        assertTrue(result is CardGateway.SendResult.NeedsLogin)
    }

    @Test
    fun `서버가 401이면 다시 로그인 안내`() {
        server.route("/rest/v1/ledger_webhook_tokens") { TinyHttpServer.Response(200, "[{\"token\":\"lk_existing\"}]") }
        server.route("/rest/v1/rpc/ingest_card_notification") { TinyHttpServer.Response(401, "{\"message\":\"JWT expired\"}") }
        server.start()

        val settings = FakeSettings(freshSession())
        val result = gateway(settings).send(input)
        assertTrue(result is CardGateway.SendResult.NeedsLogin)
    }

    @Test
    fun `인터넷이 없으면 대기열로`() {
        // 아무도 듣지 않는 포트 — 연결 거부
        val client = SupabaseClient(
            http = HttpClient(connectTimeoutMs = 1_000, readTimeoutMs = 1_000),
            baseUrl = "http://127.0.0.1:1",
            apiKey = "test_key",
        )
        val settings = FakeSettings(freshSession())
        val result = CardGateway(settings, client).send(input)
        assertTrue(result is CardGateway.SendResult.Waiting)
    }
}
