package com.ledgermanager.ledger

import android.app.Application
import com.ledgermanager.ledger.data.CardPrefs
import com.ledgermanager.ledger.work.CardDrainScheduler

class CollectorApplication : Application() {

    override fun onCreate() {
        super.onCreate()
        // 지난번에 못 보낸 카드 알림이 남아 있으면 네트워크가 돌아올 때 다시 보내도록 예약한다.
        try {
            if (CardPrefs(this).loadQueue().isNotEmpty()) CardDrainScheduler.schedule(this)
        } catch (t: Throwable) {
            // 앱 시작을 막지 않는다.
        }
    }
}
