package com.ledgermanager.ledger.card

import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.util.Collections
import kotlin.concurrent.thread

/**
 * 테스트용 아주 작은 HTTP 서버(JDK 표준 라이브러리만 사용).
 *
 * `com.sun.net.httpserver` 는 Android 단위 테스트 컴파일에서 보이지 않아 직접 만들었다.
 * 요청 한 건마다 연결을 닫는 단순한 방식이라 HttpURLConnection 과도 문제없이 맞물린다.
 */
class TinyHttpServer {

    data class Request(
        val method: String,
        val path: String,
        val headers: Map<String, String>,
        val body: String,
    )

    data class Response(val status: Int, val body: String)

    private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val routes = mutableMapOf<String, (Request) -> Response>()
    val requests: MutableList<Request> = Collections.synchronizedList(mutableListOf())
    private var worker: Thread? = null

    val port: Int get() = socket.localPort
    val baseUrl: String get() = "http://127.0.0.1:" + port

    fun route(pathPrefix: String, handler: (Request) -> Response): TinyHttpServer {
        routes[pathPrefix] = handler
        return this
    }

    fun start(): TinyHttpServer {
        worker = thread(isDaemon = true, name = "tiny-http") {
            while (!socket.isClosed) {
                try {
                    socket.accept().use { client ->
                        client.soTimeout = 5_000
                        val request = readRequest(client.getInputStream()) ?: return@use
                        requests.add(request)
                        val response = routes.entries
                            .filter { request.path.startsWith(it.key) }
                            .maxByOrNull { it.key.length }
                            ?.value?.invoke(request)
                            ?: Response(404, "{\"error\":\"not found\"}")
                        writeResponse(client.getOutputStream(), response)
                    }
                } catch (e: Exception) {
                    // 소켓이 닫히면 루프를 끝낸다.
                }
            }
        }
        return this
    }

    fun stop() {
        try {
            socket.close()
        } catch (e: Exception) {
        }
    }

    private fun readRequest(input: InputStream): Request? {
        val requestLine = readLine(input) ?: return null
        val parts = requestLine.split(" ")
        if (parts.size < 2) return null
        val headers = LinkedHashMap<String, String>()
        while (true) {
            val line = readLine(input) ?: break
            if (line.isEmpty()) break
            val idx = line.indexOf(':')
            if (idx > 0) headers[line.substring(0, idx).trim().lowercase()] = line.substring(idx + 1).trim()
        }
        val length = headers["content-length"]?.toIntOrNull() ?: 0
        val body = if (length > 0) {
            val bytes = ByteArray(length)
            var read = 0
            while (read < length) {
                val n = input.read(bytes, read, length - read)
                if (n < 0) break
                read += n
            }
            String(bytes, 0, read, Charsets.UTF_8)
        } else ""
        return Request(parts[0], parts[1], headers, body)
    }

    private fun readLine(input: InputStream): String? {
        val sb = StringBuilder()
        var c = input.read()
        if (c < 0) return null
        while (c >= 0) {
            if (c == '\n'.code) break
            if (c != '\r'.code) sb.append(c.toChar())
            c = input.read()
        }
        return sb.toString()
    }

    private fun writeResponse(out: OutputStream, response: Response) {
        val bytes = response.body.toByteArray(Charsets.UTF_8)
        val head = buildString {
            append("HTTP/1.1 ").append(response.status).append(" ").append(reason(response.status)).append("\r\n")
            append("Content-Type: application/json; charset=utf-8\r\n")
            append("Content-Length: ").append(bytes.size).append("\r\n")
            append("Connection: close\r\n\r\n")
        }
        out.write(head.toByteArray(Charsets.UTF_8))
        out.write(bytes)
        out.flush()
    }

    private fun reason(status: Int): String = when (status) {
        200 -> "OK"
        201 -> "Created"
        400 -> "Bad Request"
        401 -> "Unauthorized"
        404 -> "Not Found"
        else -> "OK"
    }
}
