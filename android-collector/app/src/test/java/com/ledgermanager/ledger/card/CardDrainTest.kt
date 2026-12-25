package com.ledgermanager.ledger.card

import com.ledgermanager.ledger.data.AuthSession
import com.ledgermanager.ledger.data.QueuedCard
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** 인터넷이 끊겼다 돌아왔을 때 대기열을 다시 보내는 동작. */
class CardDrainTest {

    private class FakeStore(var session: AuthSession?) : CardQueueStore {
        override var webhookToken: String = "lk_existing"
        val queue = mutableListOf<QueuedCard>()
        val logs = mutableMapOf<String, Pair<String, String>>()
        override fun loadSession(): AuthSession? = session
        override fun saveSession(session: AuthSession?) {
            this.session = session
        }
        override fun loadQueue(): MutableList<QueuedCard> = queue.toMutableList()
        override fun removeQueued(id: String) {
            queue.removeAll { it.id == id }
        }
        override fun markQueuedAttempt(id: String) {
            val idx = queue.indexOfFirst { it.id == id }
            if (idx >= 0) queue[idx] = queue[idx].copy(attempts = queue[idx].attempts + 1)
        }
        override fun updateLog(id: String, status: String, message: String) {
            logs[id] = status to message
        }
    }

    private lateinit var server: TinyHttpServer

    @Before
    fun setUp() {
        server = TinyHttpServer()
    }

    @After
    fun tearDown() {
        server.stop()
    }

    private fun session() = AuthSession("at", "rt", "11111111-2222-3333-4444-555555555555", "me@example.com", System.currentTimeMillis() + 3_600_000L)

    private fun item(id: String, amount: Long) = QueuedCard(
        id = id,
        app = "현대카드",
        title = "현대카드",
        body = "[현대카드] 12/02 15:20 스타벅스 강남점 ${"%,d".format(amount)}원 일시불 승인",
        postedAtMillis = 1_767_054_000_000L,
    )

    @Test
    fun `대기 중이던 결제를 모두 보내고 대기열을 비운다`() {
        server.route("/rest/v1/rpc/ingest_card_notification") { TinyHttpServer.Response(200, "{\"ok\":true}") }
        server.start()
        val store = FakeStore(session())
        store.queue.add(item("a", 12_500))
        store.queue.add(item("b", 8_900))

        val client = SupabaseClient(HttpClient(3_000, 5_000), server.baseUrl, "test_key")
        val sent = CardGateway(store, client).drainQueue(store)

        assertEquals(2, sent)
        assertTrue(store.queue.isEmpty())
        assertEquals("sent", store.logs["a"]?.first)
        assertEquals("sent", store.logs["b"]?.first)
    }

    @Test
    fun `오프라인이면 대기열에 남기고 시도 횟수를 올린다`() {
        val client = SupabaseClient(HttpClient(1_000, 1_000), "http://127.0.0.1:1", "test_key")
        val store = FakeStore(session())
        store.queue.add(item("a", 12_500))

        val sent = CardGateway(store, client).drainQueue(store)

        assertEquals(0, sent)
        assertEquals(1, store.queue.size)
        assertEquals(1, store.queue.first().attempts)
        assertEquals("waiting", store.logs["a"]?.first)
    }

    @Test
    fun `로그인이 없으면 보내지 않고 그대로 둔다`() {
        server.start()
        val store = FakeStore(null)
        store.queue.add(item("a", 12_500))

        val client = SupabaseClient(HttpClient(1_000, 1_000), server.baseUrl, "test_key")
        val sent = CardGateway(store, client).drainQueue(store)

        assertEquals(0, sent)
        assertEquals(1, store.queue.size)
        assertEquals("waiting", store.logs["a"]?.first)
        assertTrue(store.logs["a"]?.second.orEmpty().contains("로그인"))
    }
}
