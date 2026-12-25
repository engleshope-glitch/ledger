package com.ledgermanager.ledger

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import com.ledgermanager.ledger.card.CardGateway
import com.ledgermanager.ledger.card.CardNotificationListenerService
import com.ledgermanager.ledger.card.CardUiNotifier
import com.ledgermanager.ledger.card.SupabaseClient
import com.ledgermanager.ledger.card.SyncConfig
import com.ledgermanager.ledger.data.CardLogEntry
import com.ledgermanager.ledger.data.CardPrefs
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 가계부 카드알림 수집기 — 이 앱의 **유일한 화면**.
 *
 * 웹앱(가계부 PWA)의 화면·기능은 모두 웹앱에 두고, 이 앱은 카드 결제 알림 수집만 한다.
 *  - ☁️ 가계부 계정: 웹앱 `☁️ 클라우드 동기화` 와 같은 이메일·비밀번호(Supabase Auth)로 로그인.
 *    세션 모양은 기존 앱·웹앱(`AuthSession`)과 같고, 비밀번호는 저장하지 않는다.
 *  - 수집 상태: 알림 접근 권한 바로가기, 서비스 연결, 수신/보냄/대기 건수, 최근 전송 시각.
 *  - 수집 일시정지 토글(`CardPrefs.enabled`) — 알림 서비스가 이 값을 그대로 본다.
 *  - 최근 자동 인식·기록 — 기존 `CardPrefs.loadLogs()` 목록(보냄/대기/건너뜀 + 이유).
 *  - 🌐 가계부 웹앱 열기 / 주소 복사.
 *
 * 수신·파싱·전송은 기존 가계부 앱(`secretray/android-apps/ledger-app`)의
 * `CardNotificationListenerService` · `CardAlertParser` · `CardGateway` · `SupabaseClient` 를 그대로 가져와 쓴다.
 * WebView·웹 에셋·위젯·Compose·WorkManager·coroutines 는 없다(외부 라이브러리 0).
 */
class MainActivity : Activity() {

    private lateinit var prefs: CardPrefs

    private lateinit var switchEnabled: Switch
    private lateinit var tvPausedNote: TextView
    private lateinit var tvPermission: TextView
    private lateinit var tvService: TextView
    private lateinit var tvRestrictedWarning: TextView
    private lateinit var btnPermission: Button
    private lateinit var btnAppInfo: Button
    private lateinit var tvStatsCounts: TextView
    private lateinit var tvLastSent: TextView
    private lateinit var tvLastPosted: TextView
    private lateinit var tvNotice: TextView
    private lateinit var btnDrain: Button

    private lateinit var tvLoginState: TextView
    private lateinit var layoutLogin: LinearLayout
    private lateinit var inputEmail: EditText
    private lateinit var inputPassword: EditText
    private lateinit var btnLogin: Button
    private lateinit var btnLogout: Button
    private lateinit var tvLoginMessage: TextView

    private lateinit var tvLogsEmpty: TextView
    private lateinit var layoutLogs: LinearLayout

    private lateinit var btnOpenWeb: Button
    private lateinit var btnCopyWeb: Button
    private lateinit var tvVersion: TextView

    private var busy = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        prefs = CardPrefs(this)

        switchEnabled = findViewById(R.id.switch_enabled)
        tvPausedNote = findViewById(R.id.tv_paused_note)
        tvPermission = findViewById(R.id.tv_permission)
        tvService = findViewById(R.id.tv_service)
        tvRestrictedWarning = findViewById(R.id.tv_restricted_warning)
        btnPermission = findViewById(R.id.btn_permission)
        btnAppInfo = findViewById(R.id.btn_app_info)
        tvStatsCounts = findViewById(R.id.tv_stats_counts)
        tvLastSent = findViewById(R.id.tv_last_sent)
        tvLastPosted = findViewById(R.id.tv_last_posted)
        tvNotice = findViewById(R.id.tv_notice)
        btnDrain = findViewById(R.id.btn_drain)

        tvLoginState = findViewById(R.id.tv_login_state)
        layoutLogin = findViewById(R.id.layout_login)
        inputEmail = findViewById(R.id.input_email)
        inputPassword = findViewById(R.id.input_password)
        btnLogin = findViewById(R.id.btn_login)
        btnLogout = findViewById(R.id.btn_logout)
        tvLoginMessage = findViewById(R.id.tv_login_message)

        tvLogsEmpty = findViewById(R.id.tv_logs_empty)
        layoutLogs = findViewById(R.id.layout_logs)

        btnOpenWeb = findViewById(R.id.btn_open_web)
        btnCopyWeb = findViewById(R.id.btn_copy_web)
        tvVersion = findViewById(R.id.tv_version)

        applySystemBarInsets(findViewById<ScrollView>(R.id.root_scroll))

        switchEnabled.isChecked = prefs.enabled
        switchEnabled.setOnCheckedChangeListener { _, checked ->
            prefs.enabled = checked
            refreshStatus()
        }
        btnPermission.setOnClickListener { openNotificationAccessSettings() }
        btnAppInfo.setOnClickListener { openAppInfo() }
        btnDrain.setOnClickListener { drainNow() }

        btnLogin.setOnClickListener { signIn() }
        inputPassword.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_DONE) {
                signIn()
                true
            } else {
                false
            }
        }
        btnLogout.setOnClickListener { logout() }

        btnOpenWeb.setOnClickListener { openWebApp() }
        btnCopyWeb.setOnClickListener { copyWebLink() }

        prefs.lastEmail.takeIf { it.isNotBlank() }?.let { inputEmail.setText(it) }
        refreshStatus()
    }

    override fun onResume() {
        super.onResume()
        // 가계부로 보낸 직후 화면이 떠 있으면 상태를 바로 새로 그린다.
        CardUiNotifier.attach { runOnUiThread { if (!isFinishing) refreshStatus() } }
        refreshStatus()
    }

    override fun onPause() {
        CardUiNotifier.detach()
        super.onPause()
    }

    /* ------------------------------------------------------------ 화면 상태 */

    private fun refreshStatus() {
        val enabled = prefs.enabled
        if (switchEnabled.isChecked != enabled) switchEnabled.isChecked = enabled
        tvPausedNote.visibility = if (enabled) View.GONE else View.VISIBLE

        val hasAccess = CardNotificationListenerService.isNotificationAccessEnabled(this)
        val connected = CardNotificationListenerService.connected

        tvPermission.text = getString(if (hasAccess) R.string.permission_on else R.string.permission_off)
        tvPermission.setTextColor(getColor(if (hasAccess) R.color.positive else R.color.error))
        btnPermission.text = getString(if (hasAccess) R.string.btn_permission_on else R.string.btn_permission_off)

        tvService.text = getString(if (connected) R.string.service_connected else R.string.service_disconnected)
        tvService.setTextColor(getColor(if (connected) R.color.text_muted else R.color.text_secondary))

        val needsRestrictedHelp = !hasAccess && Build.VERSION.SDK_INT >= 33
        tvRestrictedWarning.visibility = if (needsRestrictedHelp) View.VISIBLE else View.GONE
        btnAppInfo.visibility = if (needsRestrictedHelp) View.VISIBLE else View.GONE

        val queue = prefs.loadQueue().size
        tvStatsCounts.text = getString(R.string.stats_counts, prefs.receivedCount, prefs.sentCount, queue)

        val lastSent = prefs.lastSentAtMillis
        tvLastSent.text = if (lastSent > 0L) {
            getString(R.string.last_sent_at, formatDateTime(lastSent))
        } else {
            getString(R.string.last_sent_none)
        }

        val lastPosted = CardNotificationListenerService.lastPostedAt
        tvLastPosted.text = if (lastPosted > 0L) {
            getString(R.string.last_posted_at, formatTime(lastPosted))
        } else {
            getString(R.string.last_posted_none)
        }

        val notice = prefs.lastNotice
        tvNotice.visibility = if (notice.isEmpty()) View.GONE else View.VISIBLE
        tvNotice.text = notice

        val session = prefs.loadSession()
        if (session == null) {
            tvLoginState.text = getString(R.string.login_state_out)
            layoutLogin.visibility = View.VISIBLE
            btnLogout.visibility = View.GONE
        } else {
            tvLoginState.text = getString(R.string.login_state_in, session.email.ifEmpty { "—" })
            layoutLogin.visibility = View.GONE
            btnLogout.visibility = View.VISIBLE
            if (inputEmail.text.isNullOrBlank() && session.email.isNotEmpty()) inputEmail.setText(session.email)
        }

        refreshLogs()

        tvVersion.text = getString(R.string.version_footer, BuildConfig.VERSION_NAME)
        btnDrain.isEnabled = !busy
    }

    private fun refreshLogs() {
        val logs = prefs.loadLogs().sortedByDescending { it.atMillis }.take(20)
        layoutLogs.removeAllViews()
        tvLogsEmpty.visibility = if (logs.isEmpty()) View.VISIBLE else View.GONE
        logs.forEachIndexed { index, log ->
            if (index > 0) {
                layoutLogs.addView(View(this).apply {
                    layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1))
                    setBackgroundColor(getColor(R.color.divider))
                })
            }
            layoutLogs.addView(buildLogRow(log))
        }
    }

    private fun buildLogRow(log: CardLogEntry): View {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
            setPadding(0, dp(8), 0, dp(8))
        }
        val left = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        left.addView(TextView(this).apply {
            text = log.label.ifEmpty { getString(R.string.log_fallback_label) }
            textSize = 14f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(getColor(R.color.text_primary))
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        })
        left.addView(TextView(this).apply {
            text = getString(R.string.log_sub, log.app, formatShort(log.atMillis))
            textSize = 11f
            setTextColor(getColor(R.color.text_muted))
        })
        if (log.message.isNotEmpty()) {
            left.addView(TextView(this).apply {
                text = log.message
                textSize = 11f
                setTextColor(getColor(R.color.text_secondary))
                setPadding(0, dp(2), 0, 0)
            })
        }
        row.addView(left)

        val right = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.END
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
            setPadding(dp(8), 0, 0, 0)
        }
        if (log.amount > 0L) {
            right.addView(TextView(this).apply {
                text = "%,d원".format(log.amount)
                textSize = 14f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(getColor(R.color.text_primary))
                gravity = Gravity.END
            })
        }
        val (statusLabel, statusColor) = when (log.status) {
            "sent" -> getString(R.string.log_status_sent) to R.color.positive
            "waiting" -> getString(R.string.log_status_waiting) to R.color.warning
            else -> getString(R.string.log_status_skipped) to R.color.text_muted
        }
        right.addView(TextView(this).apply {
            text = statusLabel
            textSize = 11f
            setTextColor(getColor(statusColor))
            gravity = Gravity.END
        })
        row.addView(right)
        return row
    }

    /* ------------------------------------------------------------ 로그인 */

    private fun signIn() {
        if (busy) return
        val email = inputEmail.text.toString().trim()
        val password = inputPassword.text.toString()
        if (email.isEmpty() || password.isEmpty()) {
            showLoginMessage(getString(R.string.login_need_both), isError = true)
            return
        }
        setBusy(true)
        showLoginMessage(getString(R.string.login_signing_in), isError = false)
        val appPrefs = prefs
        runBg {
            val result = SupabaseClient().signInWithPassword(email, password)
            post {
                setBusy(false)
                when (result) {
                    is SupabaseClient.SignInResult.Ok -> {
                        // 다른 계정으로 로그인해도 이전 계정의 개인 토큰으로 보내지 않도록 토큰을 비운다.
                        appPrefs.webhookToken = ""
                        appPrefs.saveSession(result.session)
                        appPrefs.lastEmail = email
                        inputPassword.setText("")
                        showLoginMessage(getString(R.string.login_done), isError = false)
                        refreshStatus()
                    }
                    is SupabaseClient.SignInResult.Failed -> {
                        showLoginMessage(result.message, isError = true)
                    }
                }
            }
        }
    }

    private fun logout() {
        if (busy) return
        prefs.saveSession(null)
        prefs.webhookToken = ""
        inputPassword.setText("")
        showLoginMessage(getString(R.string.login_logged_out), isError = false)
        refreshStatus()
    }

    private fun drainNow() {
        if (busy) return
        if (prefs.loadSession() == null) {
            showLoginMessage(getString(R.string.login_state_out), isError = true)
            return
        }
        val before = prefs.loadQueue().size
        if (before == 0) {
            showLoginMessage(getString(R.string.drain_nothing), isError = false)
            return
        }
        setBusy(true)
        showLoginMessage(getString(R.string.drain_running), isError = false)
        val appPrefs = prefs
        runBg {
            val sent = try {
                CardGateway(appPrefs).drainQueue(appPrefs)
            } catch (t: Throwable) {
                0
            }
            val remaining = appPrefs.loadQueue().size
            post {
                setBusy(false)
                val message = if (remaining > 0) {
                    getString(R.string.drain_result_remaining, before, sent, remaining)
                } else {
                    getString(R.string.drain_result, before, sent)
                }
                showLoginMessage(message, isError = false)
                refreshStatus()
            }
        }
    }

    /* ------------------------------------------------------------ 웹앱 · 권한 */

    private fun openWebApp() {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(SyncConfig.WEB_APP_URL)))
        } catch (e: Exception) {
            Toast.makeText(this, R.string.web_no_browser, Toast.LENGTH_SHORT).show()
        }
    }

    private fun copyWebLink() {
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        clipboard?.setPrimaryClip(ClipData.newPlainText("가계부 웹앱 주소", SyncConfig.WEB_APP_URL))
        Toast.makeText(this, R.string.web_copied, Toast.LENGTH_SHORT).show()
    }

    private fun openNotificationAccessSettings() {
        // Android 11+ 에서는 이 앱의 리스너 항목으로 바로 데려간다(없으면 아래 목록 화면으로).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                val detail = Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS).apply {
                    putExtra(
                        Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                        ComponentName(this@MainActivity, CardNotificationListenerService::class.java).flattenToString(),
                    )
                }
                startActivity(detail)
                return
            } catch (e: Exception) {
                // 일부 제조사는 상세 화면을 지원하지 않는다 — 아래 목록 화면으로 내려간다.
            }
        }
        val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
        try {
            startActivity(intent)
        } catch (e: Exception) {
            try {
                startActivity(Intent(Settings.ACTION_SETTINGS))
            } catch (e2: Exception) {
                Toast.makeText(this, "설정 화면을 열지 못했어요", Toast.LENGTH_SHORT).show()
            }
        }
    }

    /** Android 13+ '제한된 설정 허용'은 앱 정보 화면의 오른쪽 위 메뉴에 있다. */
    private fun openAppInfo() {
        try {
            startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + packageName)),
            )
        } catch (e: Exception) {
            Toast.makeText(this, "앱 정보 화면을 열지 못했어요", Toast.LENGTH_SHORT).show()
        }
    }

    /* ------------------------------------------------------------ 도우미 */

    private fun showLoginMessage(message: String, isError: Boolean) {
        tvLoginMessage.text = message
        tvLoginMessage.setTextColor(getColor(if (isError) R.color.error else R.color.text_secondary))
        tvLoginMessage.visibility = View.VISIBLE
    }

    private fun setBusy(value: Boolean) {
        busy = value
        btnLogin.isEnabled = !value
        btnLogout.isEnabled = !value
        btnDrain.isEnabled = !value
    }

    /** targetSdk 35 — Android 15 부터 화면이 상태바·내비게이션 바 뒤까지 그려지므로 인셋을 한 번만 적용한다. */
    @Suppress("DEPRECATION")
    private fun applySystemBarInsets(root: View) {
        root.setOnApplyWindowInsetsListener { v, insets ->
            if (Build.VERSION.SDK_INT >= 30) {
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime())
                v.setPadding(0, bars.top, 0, bars.bottom)
            } else {
                v.setPadding(0, insets.systemWindowInsetTop, 0, insets.systemWindowInsetBottom)
            }
            insets
        }
    }

    private fun formatDateTime(millis: Long): String =
        SimpleDateFormat("yyyy.MM.dd HH:mm:ss", Locale.KOREA).format(Date(millis))

    private fun formatTime(millis: Long): String =
        SimpleDateFormat("HH:mm:ss", Locale.KOREA).format(Date(millis))

    private fun formatShort(millis: Long): String =
        SimpleDateFormat("MM.dd HH:mm", Locale.KOREA).format(Date(millis))

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density + 0.5f).toInt()

    private fun post(block: () -> Unit) {
        runOnUiThread { if (!isFinishing && !isDestroyed) block() }
    }

    private fun runBg(block: () -> Unit) {
        Thread(block, "ledger-collector").apply { isDaemon = true }.start()
    }
}
