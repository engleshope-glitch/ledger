package com.ledgermanager.ledger.card

/**
 * 카드 알림을 서버로 보낸 직후, 화면(WebView)이 떠 있으면 가계부에 바로 반영하도록 알린다.
 *
 * 가계부 웹앱은 열릴 때·동기화 상태가 바뀔 때만 새 알림을 확인하므로, 앱을 보고 있는 동안
 * 결제가 들어오면 화면에 바로 나타나지 않을 수 있다. 그때 화면 쪽에 "지금 확인"을 눌러 준다.
 * (화면이 없으면 아무 일도 하지 않는다 — 다음에 앱을 열 때 자동으로 들어간다)
 */
object CardUiNotifier {

    @Volatile
    private var listener: (() -> Unit)? = null

    fun attach(callback: () -> Unit) {
        listener = callback
    }

    fun detach() {
        listener = null
    }

    fun notifyRecorded() {
        try {
            listener?.invoke()
        } catch (t: Throwable) {
            // 화면 알림 실패가 기록을 막지 않는다.
        }
    }
}
