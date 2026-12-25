package com.ledgermanager.ledger.core

import java.time.Instant
import java.time.ZoneOffset

/**
 * 카드 결제 알림 한 건을 해석한 결과.
 *
 * 이 앱은 알림 원문을 그대로 Supabase(`ledger_inbox`)로 보내고, 가계부 웹앱(v2.21)이
 * 그 표를 읽어 지출 내역으로 바꾼다. 여기서 하는 해석은 두 가지에 쓴다.
 *  1) 결제가 아닌 알림(취소·거절·입금·광고)과 중복 알림을 걸러 서버에 쌓지 않는다.
 *  2) 설정 화면의 '최근 자동 인식' 목록에 무엇을 어떻게 알아봤는지 보여 준다.
 *
 * 규칙은 `ledger-v221/index.html` 의 `parseCardNotification` 과 같게 맞췄다.
 * (같은 문구를 양쪽에서 다르게 해석하면 기록이 어긋나므로)
 */
data class CardAlert(
    val ok: Boolean,
    val kind: CardKind,
    val app: String,
    val title: String,
    val body: String,
    val amount: Long,
    val method: String,
    val merchant: String,
    val category: String,
    val installmentMonths: Int,
    /** 한국 날짜 yyyy-MM-dd (알림이 온 시각 기준) */
    val date: String,
    val postedAtMillis: Long,
    val reason: String,
) {
    /** 중복 판단에 쓰는 서명 — 같은 날짜·같은 금액이 3분 안에 또 오면 중복으로 본다. */
    fun signature(): CardSignature = CardSignature(date, amount, postedAtMillis)
}

enum class CardKind { PAYMENT, INCOME, DECLINED, CANCEL, NOTICE, OTHER, UNKNOWN }

/** 최근에 넣은 결제의 서명. 중복 알림을 거르는 데 쓴다. */
data class CardSignature(val date: String, val amount: Long, val postedAtMillis: Long)

/** 알림 하나(제목·본문·앱 이름·온 시각). */
data class CardNotificationInput(
    val appLabel: String,
    val title: String,
    val body: String,
    val postedAtMillis: Long,
)

object CardAlertParser {

    /** 같은 날짜·같은 금액이 이 시간 안에 두 번 오면 1건만 넣는다(삼성월렛 + 카드사 앱 동시 알림 등). */
    const val DUPLICATE_WINDOW_MS = 180_000L

    private val KST = ZoneOffset.ofHours(9)

    private val AMOUNT_RE = Regex("(\\d{1,3}(?:,\\d{3})+|\\d{3,})\\s*원")

    /** 삼성월렛 등 `₩19,800` 처럼 원 표시 대신 통화 기호를 붙인 금액. */
    private val AMOUNT_WON_SYMBOL_RE = Regex("[₩￦]\\s*(\\d{1,3}(?:,\\d{3})+|\\d{3,})")

    /** `일시불`처럼 승인·결제라는 말 없이 결제임을 나타내는 문구까지 포함한다(예: `현대백화점 32,000원 일시불`). */
    private val PAY_RE = Regex("(승인|결제|출금|사용|이용|충전|구매|일시불|할부)")
    private val INCOME_RE = Regex("(입금|수입|급여|이자\\s*입금|배당\\s*지급)")
    private val DECLINE_RE = Regex("(거절|한도\\s*초과|잔액\\s*부족|사용\\s*정지|분실|도난|승인\\s*실패|결제\\s*실패|비밀번호\\s*오류)")
    private val CANCEL_RE = Regex("(승인\\s*취소|결제\\s*취소|취소\\s*승인|매입\\s*취소|부분\\s*취소|전액\\s*취소|환불|취소)")
    private val NOTICE_RE = Regex("(청구|명세서|결제\\s*예정|이용\\s*내역|이벤트|혜택|당첨|안내|공지|광고|쿠폰|포인트\\s*소멸)")
    private val AMOUNT_NOISE_RE = Regex("(잔액|잔여|누적|한도|포인트|캐시백|마일리지|할인|예상|이후|잔금|합계|총\\s*금액)")

    private data class Brand(val name: String, val re: Regex)

    private val BRANDS = listOf(
        Brand("KB국민카드", Regex("KB\\s*국민\\s*카드|국민\\s*카드|KB\\s*카드|KB\\s*Pay", RegexOption.IGNORE_CASE)),
        Brand("현대카드", Regex("현대\\s*카드")),
        Brand("삼성카드", Regex("삼성\\s*카드")),
        Brand("롯데카드", Regex("롯데\\s*카드")),
        Brand("신한카드", Regex("신한\\s*카드|신한\\s*SOL|SOL\\s*Pay", RegexOption.IGNORE_CASE)),
        Brand("하나카드", Regex("하나\\s*카드|하나\\s*Pay", RegexOption.IGNORE_CASE)),
        Brand("우리카드", Regex("우리\\s*카드")),
        Brand("NH농협카드", Regex("NH\\s*(?:농협)?\\s*카드|농협\\s*카드", RegexOption.IGNORE_CASE)),
        Brand("BC카드", Regex("BC\\s*카드|비씨\\s*카드", RegexOption.IGNORE_CASE)),
        Brand("카카오뱅크", Regex("카카오\\s*뱅크")),
        Brand("카카오페이", Regex("카카오\\s*페이")),
        Brand("토스", Regex("토스")),
        Brand("네이버페이", Regex("네이버\\s*페이")),
        Brand("삼성월렛", Regex("삼성\\s*월렛|삼성\\s*페이|Samsung\\s*Wallet", RegexOption.IGNORE_CASE)),
    )

    private data class CategoryRule(val label: String, val re: Regex)

    private val CATEGORY_RULES = listOf(
        CategoryRule("저축", Regex("증권|ISA|예탁금|펀드|ETF|적립식|청약", RegexOption.IGNORE_CASE)),
        CategoryRule("구독", Regex("넷플릭스|유튜브\\s*프리미엄|유튜브|멜론|지니뮤직|왓챠|티빙|웨이브|쿠팡\\s*플레이|디즈니|애플\\s*뮤직|스포티파이|챗지피티|ChatGPT|클로드|Claude|구글\\s*원|마이크로소프트|MS\\s*365", RegexOption.IGNORE_CASE)),
        CategoryRule("교통", Regex("주유|GS\\s*칼텍스|SK\\s*엔크린|SK\\s*에너지|S-OIL|에스오일|오일뱅크|주차|하이패스|통행료|택시|카카오\\s*T|버스|지하철|코레일|SRT|KTX|대리\\s*운전|정비|타이어|세차", RegexOption.IGNORE_CASE)),
        CategoryRule("취미", Regex("골프|스크린\\s*골프|연습장|가죽|공예|클라이밍|낚시|캠핑|테니스|수영|헬스|필라테스")),
        CategoryRule("가족", Regex("키즈|어린이|유치원|아동|육아|장난감|토이|학원")),
        CategoryRule("데이트", Regex("영화|CGV|롯데\\s*시네마|메가박스|데이트|놀이공원|에버랜드|롯데월드|전시|공연", RegexOption.IGNORE_CASE)),
        CategoryRule("식비", Regex("카페|커피|스타벅스|투썸|이디야|메가\\s*커피|빽다방|컴포즈|파리바게뜨|배스킨|던킨|베이커리|빵|식당|국밥|김밥|분식|치킨|피자|버거|맥도날드|롯데리아|서브웨이|샐러드|중국집|반점|횟집|고기|갈비|삼겹|냉면|떡볶이|배달|배민|요기요|쿠팡이츠|뷔페|레스토랑|주점|호프", RegexOption.IGNORE_CASE)),
        CategoryRule("생활비", Regex("편의점|GS25|CU\\s*편의점|씨유|세븐일레븐|이마트\\s*24|마트|이마트|홈플러스|롯데마트|코스트코|하나로|다이소|생활|세탁|약국|병원|의원|치과|한의원|안경|문구|무신사|올리브영|유니클로|쿠팡", RegexOption.IGNORE_CASE)),
    )

    /** 앱 이름·본문에서 카드사(결제수단) 이름을 찾는다. 없으면 빈 값. */
    fun methodIn(text: String): String {
        for (b in BRANDS) if (b.re.containsMatchIn(text)) return b.name
        return ""
    }

    fun isCardSource(appLabel: String, packageName: String, title: String, body: String): Boolean {
        val hay = (appLabel + " " + title + " " + body).trim()
        if (methodIn(hay).isNotEmpty()) return true
        if (Regex("카드|페이|월렛|뱅크|card|pay|wallet", RegexOption.IGNORE_CASE).containsMatchIn(appLabel)) return true
        val pkg = packageName.lowercase()
        if (listOf(
            "card", "kakaobank", "kakaopay", "toss", "naverpay", "naverfin", "samsungcard",
            "shinhan", "hyundai", "lottecard", "hanacard", "hanaskcard", "wooricard", "nonghyup",
            "kbcard", "bccard", "spay", "wallet", "kbpay", "hanapay",
        ).any { pkg.contains(it) }) return true
        // 문자 앱이 띄운 카드 승인 문자([Web발신] …)도 읽는다. 개인 문자·은행 입출금 문자는 승인/일시불/할부가 없어 걸러진다.
        val smsApp = Regex("메시지|문자|messages?|sms", RegexOption.IGNORE_CASE).containsMatchIn(appLabel)
        val webSend = Regex("\\[?\\s*(?:web|웹)\\s*발신\\s*\\]?", RegexOption.IGNORE_CASE).containsMatchIn(hay)
        if (smsApp && webSend && Regex("(승인|일시불|할부)").containsMatchIn(hay)) return true
        return false
    }

    /**
     * 알림 extras 여러 칸(본문·큰 본문·요약·줄 목록)을 하나로 합친다.
     * 카드 앱에 따라 본문이 잘린 EXTRA_TEXT 에 요약만 오고 전체 문구는 EXTRA_BIG_TEXT·줄 목록에 있는 경우가 있어
     * 긴 쪽을 남기고, 이미 들어 있는 문구는 한 번만 남긴다.
     */
    fun notificationText(
        text: String?,
        bigText: String? = null,
        summaryText: String? = null,
        subText: String? = null,
        lines: List<String>? = null,
    ): String {
        val kept = mutableListOf<String>()
        fun add(raw: String?) {
            val t = raw?.trim().orEmpty()
            if (t.isEmpty()) return
            if (kept.any { it.contains(t) }) return
            kept.removeAll { t.contains(it) }
            kept.add(t)
        }
        add(text); add(bigText); add(summaryText); add(subText)
        lines?.forEach { add(it) }
        return kept.joinToString("\n")
    }

    /** 금액 — '잔액·누적·한도·포인트' 앞에 붙은 숫자는 건너뛰고 결제 금액을 고른다. (`12,500원` · `₩19,800` 둘 다) */
    fun amountIn(text: String): Long {
        val hits = mutableListOf<Pair<Long, Int>>()
        for (m in AMOUNT_RE.findAll(text)) {
            val v = m.groupValues[1].replace(",", "").toLongOrNull() ?: continue
            hits.add(v to m.range.first)
        }
        for (m in AMOUNT_WON_SYMBOL_RE.findAll(text)) {
            val v = m.groupValues[1].replace(",", "").toLongOrNull() ?: continue
            hits.add(v to m.range.first)
        }
        hits.sortBy { it.second }
        for ((value, index) in hits) {
            val before = text.substring(maxOf(0, index - 12), index)
            if (!AMOUNT_NOISE_RE.containsMatchIn(before)) return value
        }
        return hits.firstOrNull()?.first ?: 0L
    }

    fun installmentMonthsIn(text: String): Int {
        if (text.contains("일시불")) return 0
        val m = Regex("(\\d{1,2})\\s*개월").find(text) ?: return 0
        val n = m.groupValues[1].toIntOrNull() ?: return 0
        return if (n in 2..120) n else 0
    }

    /** 가맹점 — [Web발신]·카드사 이름·날짜·금액·일시불/승인 같은 군더더기를 지운다. */
    fun merchantIn(raw: String, method: String, appLabel: String): String {
        var s = raw
        s = Regex("\\((?:Web|웹)?\\s*발신\\)", RegexOption.IGNORE_CASE).replace(s, " ")
        s = Regex("\\[[^\\]]{0,20}\\]").replace(s, " ")
        s = Regex("[\\({][^\\)}]{0,20}[\\)}]").replace(s, " ")
        s = Regex("\\d{4}\\s*[-./]\\s*\\d{1,2}\\s*[-./]\\s*\\d{1,2}").replace(s, " ")
        s = Regex("\\d{1,2}\\s*/\\s*\\d{1,2}").replace(s, " ")
        s = Regex("\\d{1,2}\\s*월\\s*\\d{1,2}\\s*일").replace(s, " ")
        s = Regex("\\d{1,2}\\s*:\\s*\\d{2}(?:\\s*:\\s*\\d{2})?").replace(s, " ")
        s = Regex("오전|오후").replace(s, " ")
        s = Regex("(\\d{1,3}(?:,\\d{3})+|\\d{1,10})\\s*원").replace(s, " ")
        s = Regex("\\d{1,2}\\s*개월").replace(s, " ")
        s = Regex("[₩￦]\\s*(\\d{1,3}(?:,\\d{3})+|\\d{1,10})").replace(s, " ")
        s = Regex("승인\\s*번호\\s*[\\d-]+").replace(s, " ")
        s = Regex("(일시불|승인취소|승인|결제취소|취소|거절|결제|사용|출금|입금|충전|구매|누적|잔액|한도|포인트|캐시백|할인|무이자|할부|정상|완료|안내|알림|승인번호)").replace(s, " ")
        s = Regex("[A-Za-z]{2,5}\\s*발신", RegexOption.IGNORE_CASE).replace(s, " ")
        if (method.isNotEmpty()) s = Regex(Regex.escape(method)).replace(s, " ")
        if (appLabel.isNotEmpty() && appLabel != method) s = Regex(Regex.escape(appLabel)).replace(s, " ")
        s = Regex("[\\[\\](){}<>\"']").replace(s, " ")
        s = Regex("[:|·,]").replace(s, " ")
        s = Regex("\\s+").replace(s, " ").trim()
        s = Regex("^[-–—\\s]+|[-–—\\s]+$").replace(s, "").trim()
        return s.take(40)
    }

    fun categoryIn(text: String): String {
        for (rule in CATEGORY_RULES) if (rule.re.containsMatchIn(text)) return rule.label
        return "기타"
    }

    fun kstDate(millis: Long): String {
        val d = Instant.ofEpochMilli(millis).atOffset(KST)
        return "%04d-%02d-%02d".format(d.year, d.monthValue, d.dayOfMonth)
    }

    fun parse(input: CardNotificationInput): CardAlert {
        val appName = input.appLabel.trim()
        val title = input.title.trim()
        val body = input.body.trim()
        val raw = (title + "\n" + body).trim()
        val flat = raw.replace(Regex("\\s+"), " ").trim()
        val hay = (appName + " " + flat).trim()
        val date = kstDate(input.postedAtMillis)

        fun result(
            ok: Boolean,
            kind: CardKind,
            amount: Long = 0L,
            method: String = "",
            merchant: String = "",
            category: String = "",
            months: Int = 0,
            reason: String = "",
        ) = CardAlert(
            ok = ok, kind = kind, app = appName, title = title, body = body,
            amount = amount, method = method, merchant = merchant, category = category,
            installmentMonths = months, date = date, postedAtMillis = input.postedAtMillis, reason = reason,
        )

        if (flat.isEmpty()) return result(false, CardKind.UNKNOWN, reason = "빈 알림")

        val amount = amountIn(flat)
        val method = methodIn(hay)
        val merchant = merchantIn(raw, method, appName)
        val category = categoryIn(merchant + " " + flat)
        val months = installmentMonthsIn(flat)

        if (INCOME_RE.containsMatchIn(flat)) return result(false, CardKind.INCOME, amount, method, merchant, category, months, "입금 알림")
        if (DECLINE_RE.containsMatchIn(flat)) return result(false, CardKind.DECLINED, amount, method, merchant, category, months, "승인 거절·실패 알림")
        if (CANCEL_RE.containsMatchIn(flat)) return result(false, CardKind.CANCEL, amount, method, merchant, category, months, "취소·환불 알림")
        if (NOTICE_RE.containsMatchIn(flat) && !flat.contains("승인")) return result(false, CardKind.NOTICE, amount, method, merchant, category, months, "결제 알림이 아닌 안내")
        if (!PAY_RE.containsMatchIn(hay)) return result(false, CardKind.OTHER, amount, method, merchant, category, months, "결제 문구 없음")
        if (amount <= 0L) return result(false, CardKind.OTHER, amount, method, merchant, category, months, "금액을 찾지 못함")
        return result(true, CardKind.PAYMENT, amount, method, merchant, category, months, "")
    }

    /**
     * 중복 판단 — 같은 날짜·같은 금액이고, 같은 시각(같은 알림)이거나 3분 안이면 중복.
     * `recent` 는 최근에 넣은 결제 서명들(오래된 것부터).
     */
    fun isDuplicate(candidate: CardAlert, recent: List<CardSignature>): Boolean {
        if (!candidate.ok) return false
        for (r in recent) {
            if (r.date != candidate.date) continue
            if (r.amount != candidate.amount) continue
            if (r.postedAtMillis == candidate.postedAtMillis) return true
            if (kotlin.math.abs(r.postedAtMillis - candidate.postedAtMillis) <= DUPLICATE_WINDOW_MS) return true
        }
        return false
    }
}
