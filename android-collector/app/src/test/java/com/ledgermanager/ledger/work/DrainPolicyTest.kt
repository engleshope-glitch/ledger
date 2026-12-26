package com.ledgermanager.ledger.work

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 대기열 재전송(JobScheduler) 판단 규칙 — 원본 WorkManager `CardDrainWorker` 와 같은 규칙. */
class DrainPolicyTest {

    @Test
    fun `대기열이 비면 다시 예약하지 않는다`() {
        assertFalse(DrainPolicy.shouldRetry(remaining = 0, sent = 0, maxAttempts = 0))
    }

    @Test
    fun `하나라도 보냈으면 즉시 다시 예약하지 않는다`() {
        assertFalse(DrainPolicy.shouldRetry(remaining = 2, sent = 1, maxAttempts = 1))
    }

    @Test
    fun `못 보내고 대기열이 남으면 다시 예약한다`() {
        assertTrue(DrainPolicy.shouldRetry(remaining = 1, sent = 0, maxAttempts = 0))
        assertTrue(DrainPolicy.shouldRetry(remaining = 1, sent = 0, maxAttempts = DrainPolicy.MAX_ATTEMPTS - 1))
    }

    @Test
    fun `최대 시도 횟수를 넘기면 멈춘다`() {
        assertFalse(DrainPolicy.shouldRetry(remaining = 1, sent = 0, maxAttempts = DrainPolicy.MAX_ATTEMPTS))
    }
}
