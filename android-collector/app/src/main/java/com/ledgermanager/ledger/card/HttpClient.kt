package com.ledgermanager.ledger.card

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * 앱 안에서만 쓰는 아주 작은 HTTP 클라이언트.
 *
 * - 네트워크·서버 오류는 **예외로 터뜨리지 않고** 결과로 돌려준다(알림 처리 중 앱이 죽지 않도록).
 * - 호출은 항상 `Dispatchers.IO` 에서 한다.
 */
class HttpClient(
    private val connectTimeoutMs: Int = 15_000,
    private val readTimeoutMs: Int = 20_000,
) {

    data class Result(val status: Int, val body: String, val offline: Boolean = false) {
        val ok: Boolean get() = status in 200..299
    }

    fun get(url: String, headers: Map<String, String>): Result = request("GET", url, headers, null)

    fun post(url: String, headers: Map<String, String>, body: String): Result =
        request("POST", url, headers, body)

    fun patch(url: String, headers: Map<String, String>, body: String): Result =
        request("PATCH", url, headers, body)

    private fun request(method: String, url: String, headers: Map<String, String>, body: String?): Result {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = connectTimeoutMs
                readTimeout = readTimeoutMs
                useCaches = false
                instanceFollowRedirects = false
                for ((k, v) in headers) setRequestProperty(k, v)
                if (body != null) {
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                }
            }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { reader ->
                val sb = StringBuilder()
                val buf = CharArray(4096)
                var total = 0
                while (total < 512 * 1024) {
                    val n = reader.read(buf)
                    if (n <= 0) break
                    sb.append(buf, 0, n)
                    total += n
                }
                sb.toString()
            }.orEmpty()
            Result(status, text, offline = false)
        } catch (e: IOException) {
            Result(0, "", offline = true)
        } catch (e: Exception) {
            Result(0, "", offline = true)
        } finally {
            conn?.disconnect()
        }
    }
}
