package com.ledgermanager.ledger.core.json

/**
 * 아주 작은 JSON 값 모델.
 *
 * 이 앱은 `secretary_state.data`(jsonb) 문서를 통째로 다루면서 **할 일이 아닌 영역은
 * 손대지 않고 그대로 되돌려 보내야** 한다. 그래서 일반적인 직렬화 라이브러리 대신
 * 다음 두 가지를 보장하는 자체 구현을 쓴다.
 *
 *  - 객체의 키 순서를 그대로 유지한다(LinkedHashMap).
 *  - 숫자는 원문 표기(raw)를 그대로 보관한다(`1.0`, `1e3`, `-0` 등이 바뀌지 않는다).
 *
 * 이 두 가지 덕분에 다른 영역의 값은 파싱 → 다시 쓰기를 거쳐도 같은 바이트가 된다.
 */
sealed class JsonValue {

    object Null : JsonValue()

    data class Bool(val value: Boolean) : JsonValue()

    /** 숫자. [raw] 는 JSON 원문 그대로의 표기(`12`, `1.0`, `1e3`, `-0.5`). */
    class Num(val raw: String) : JsonValue() {
        val double: Double get() = raw.toDoubleOrNull() ?: 0.0
        val long: Long? get() = raw.toLongOrNull()
        override fun equals(other: Any?): Boolean = other is Num && other.raw == raw
        override fun hashCode(): Int = raw.hashCode()
        override fun toString(): String = raw
    }

    data class Str(val value: String) : JsonValue()

    class Arr(val items: MutableList<JsonValue> = mutableListOf()) : JsonValue() {
        val size: Int get() = items.size
        fun add(v: JsonValue): Arr {
            items.add(v)
            return this
        }
    }

    /** 키 순서를 지키는 객체. */
    class Obj(val entries: LinkedHashMap<String, JsonValue> = LinkedHashMap()) : JsonValue() {

        val size: Int get() = entries.size
        val keys: Set<String> get() = entries.keys

        operator fun get(key: String): JsonValue? = entries[key]

        fun obj(key: String): Obj? = entries[key] as? Obj
        fun arr(key: String): Arr? = entries[key] as? Arr
        fun string(key: String): String? = (entries[key] as? Str)?.value

        /** 값을 넣는다. 이미 있는 키면 순서를 유지한 채 값만 바꾼다. */
        fun put(key: String, value: JsonValue): Obj {
            entries[key] = value
            return this
        }

        fun remove(key: String): JsonValue? = entries.remove(key)

        fun contains(key: String): Boolean = entries.containsKey(key)

        override fun deepCopy(): Obj {
            val copy = Obj()
            for ((k, v) in entries) copy.entries[k] = v.deepCopy()
            return copy
        }
        companion object {
            fun of(vararg pairs: Pair<String, JsonValue>): Obj {
                val o = Obj()
                for ((k, v) in pairs) o.entries[k] = v
                return o
            }
        }
    }

    open fun deepCopy(): JsonValue = when (this) {
        is Null -> Null
        is Bool -> Bool(value)
        is Num -> Num(raw)
        is Str -> Str(value)
        is Arr -> Arr(items.mapTo(mutableListOf()) { it.deepCopy() })
        is Obj -> Obj(LinkedHashMap(entries.mapValues { (_, v) -> v.deepCopy() }))
    }

    companion object {
        fun of(value: String): Str = Str(value)
        fun of(value: Boolean): Bool = Bool(value)
        fun of(value: Int): Num = Num(value.toString())
        fun of(value: Long): Num = Num(value.toString())
        fun of(value: Double): Num = Num(value.toString())
        fun ofNullable(value: String?): JsonValue = if (value == null) Null else Str(value)
    }
}

/** 구조적 동등성(객체 키 순서는 무시, 숫자는 표기까지 비교). */
fun jsonEquals(a: JsonValue?, b: JsonValue?): Boolean {
    if (a === b) return true
    if (a == null || b == null) return false
    return when (a) {
        is JsonValue.Null -> b is JsonValue.Null
        is JsonValue.Bool -> b is JsonValue.Bool && a.value == b.value
        is JsonValue.Num -> b is JsonValue.Num && a.raw == b.raw
        is JsonValue.Str -> b is JsonValue.Str && a.value == b.value
        is JsonValue.Arr -> b is JsonValue.Arr &&
            a.size == b.size &&
            a.items.indices.all { jsonEquals(a.items[it], b.items[it]) }
        is JsonValue.Obj -> b is JsonValue.Obj &&
            a.keys == b.keys &&
            a.keys.all { jsonEquals(a[it], b[it]) }
    }
}

class JsonParseException(message: String) : IllegalArgumentException(message)

/**
 * 손으로 쓴 최소 JSON 파서/라이터.
 * - 입력 전체를 엄격하게 검사한다(남는 문자, 잘못된 이스케이프는 예외).
 * - 숫자는 원문을 그대로 보관한다.
 */
object Json {

    private const val MAX_DEPTH = 120

    fun parse(text: String): JsonValue {
        val reader = Reader(text)
        reader.skipWs()
        val value = reader.readValue(0)
        reader.skipWs()
        if (!reader.atEnd()) throw JsonParseException("JSON 뒤에 남는 문자가 있습니다 (${reader.pos})")
        return value
    }

    fun parseObjectOrNull(text: String?): JsonValue.Obj? {
        if (text.isNullOrBlank()) return null
        return try {
            parse(text) as? JsonValue.Obj
        } catch (e: JsonParseException) {
            null
        }
    }

    fun encode(value: JsonValue): String {
        val sb = StringBuilder(256)
        write(value, sb)
        return sb.toString()
    }

    private fun write(value: JsonValue, sb: StringBuilder) {
        when (value) {
            is JsonValue.Null -> sb.append("null")
            is JsonValue.Bool -> sb.append(if (value.value) "true" else "false")
            is JsonValue.Num -> sb.append(value.raw)
            is JsonValue.Str -> writeString(value.value, sb)
            is JsonValue.Arr -> {
                sb.append('[')
                for (i in value.items.indices) {
                    if (i > 0) sb.append(',')
                    write(value.items[i], sb)
                }
                sb.append(']')
            }
            is JsonValue.Obj -> {
                sb.append('{')
                var first = true
                for ((k, v) in value.entries) {
                    if (!first) sb.append(',')
                    first = false
                    writeString(k, sb)
                    sb.append(':')
                    write(v, sb)
                }
                sb.append('}')
            }
        }
    }

    private fun writeString(s: String, sb: StringBuilder) {
        sb.append('"')
        var i = 0
        while (i < s.length) {
            val c = s[i]
            when {
                c == '"' -> sb.append("\\\"")
                c == '\\' -> sb.append("\\\\")
                c == '\n' -> sb.append("\\n")
                c == '\r' -> sb.append("\\r")
                c == '\t' -> sb.append("\\t")
                c == '\b' -> sb.append("\\b")
                c == '\u000C' -> sb.append("\\f")
                c < ' ' -> sb.append("\\u").append(String.format("%04x", c.code))
                else -> sb.append(c)
            }
            i++
        }
        sb.append('"')
    }

    private class Reader(val src: String) {
        var pos = 0

        fun atEnd(): Boolean = pos >= src.length

        fun skipWs() {
            while (pos < src.length) {
                when (src[pos]) {
                    ' ', '\t', '\n', '\r' -> pos++
                    else -> return
                }
            }
        }

        fun readValue(depth: Int): JsonValue {
            if (depth > MAX_DEPTH) throw JsonParseException("JSON이 너무 깊습니다")
            if (atEnd()) throw JsonParseException("JSON이 일찍 끝났습니다")
            return when (val c = src[pos]) {
                '{' -> readObject(depth)
                '[' -> readArray(depth)
                '"' -> JsonValue.Str(readString())
                't' -> readLiteral("true", JsonValue.Bool(true))
                'f' -> readLiteral("false", JsonValue.Bool(false))
                'n' -> readLiteral("null", JsonValue.Null)
                else -> {
                    if (c == '-' || c in '0'..'9') readNumber()
                    else throw JsonParseException("알 수 없는 문자 '$c' (${pos})")
                }
            }
        }

        private fun readLiteral(word: String, value: JsonValue): JsonValue {
            if (!src.startsWith(word, pos)) throw JsonParseException("잘못된 리터럴 (${pos})")
            pos += word.length
            return value
        }

        private fun readObject(depth: Int): JsonValue.Obj {
            pos++ // {
            val obj = JsonValue.Obj()
            skipWs()
            if (pos < src.length && src[pos] == '}') {
                pos++
                return obj
            }
            while (true) {
                skipWs()
                if (atEnd() || src[pos] != '"') throw JsonParseException("키가 문자열이 아닙니다 (${pos})")
                val key = readString()
                skipWs()
                if (atEnd() || src[pos] != ':') throw JsonParseException("':' 가 없습니다 (${pos})")
                pos++
                skipWs()
                obj.entries[key] = readValue(depth + 1)
                skipWs()
                if (atEnd()) throw JsonParseException("객체가 닫히지 않았습니다")
                when (src[pos]) {
                    ',' -> pos++
                    '}' -> {
                        pos++
                        return obj
                    }
                    else -> throw JsonParseException("객체 구분자가 잘못되었습니다 (${pos})")
                }
            }
        }

        private fun readArray(depth: Int): JsonValue.Arr {
            pos++ // [
            val arr = JsonValue.Arr()
            skipWs()
            if (pos < src.length && src[pos] == ']') {
                pos++
                return arr
            }
            while (true) {
                skipWs()
                arr.items.add(readValue(depth + 1))
                skipWs()
                if (atEnd()) throw JsonParseException("배열이 닫히지 않았습니다")
                when (src[pos]) {
                    ',' -> pos++
                    ']' -> {
                        pos++
                        return arr
                    }
                    else -> throw JsonParseException("배열 구분자가 잘못되었습니다 (${pos})")
                }
            }
        }

        private fun readString(): String {
            pos++ // "
            val sb = StringBuilder()
            while (true) {
                if (atEnd()) throw JsonParseException("문자열이 닫히지 않았습니다")
                val c = src[pos++]
                when (c) {
                    '"' -> return sb.toString()
                    '\\' -> {
                        if (atEnd()) throw JsonParseException("이스케이프가 잘렸습니다")
                        when (val e = src[pos++]) {
                            '"' -> sb.append('"')
                            '\\' -> sb.append('\\')
                            '/' -> sb.append('/')
                            'b' -> sb.append('\b')
                            'f' -> sb.append('\u000C')
                            'n' -> sb.append('\n')
                            'r' -> sb.append('\r')
                            't' -> sb.append('\t')
                            'u' -> {
                                if (pos + 4 > src.length) throw JsonParseException("\\u 이스케이프가 잘렸습니다")
                                val hex = src.substring(pos, pos + 4)
                                val code = hex.toIntOrNull(16)
                                    ?: throw JsonParseException("\\u 이스케이프가 잘못되었습니다")
                                pos += 4
                                sb.append(code.toChar())
                            }
                            else -> throw JsonParseException("알 수 없는 이스케이프 \\$e")
                        }
                    }
                    else -> {
                        if (c < ' ') throw JsonParseException("문자열 안에 제어 문자가 있습니다")
                        sb.append(c)
                    }
                }
            }
        }

        private fun readNumber(): JsonValue.Num {
            val start = pos
            if (pos < src.length && src[pos] == '-') pos++
            if (atEnd()) throw JsonParseException("숫자가 잘렸습니다")
            if (src[pos] == '0') {
                pos++
            } else if (src[pos] in '1'..'9') {
                while (pos < src.length && src[pos] in '0'..'9') pos++
            } else {
                throw JsonParseException("숫자가 아닙니다 (${pos})")
            }
            if (pos < src.length && src[pos] == '.') {
                pos++
                if (atEnd() || src[pos] !in '0'..'9') throw JsonParseException("소수부가 없습니다")
                while (pos < src.length && src[pos] in '0'..'9') pos++
            }
            if (pos < src.length && (src[pos] == 'e' || src[pos] == 'E')) {
                pos++
                if (pos < src.length && (src[pos] == '+' || src[pos] == '-')) pos++
                if (atEnd() || src[pos] !in '0'..'9') throw JsonParseException("지수가 없습니다")
                while (pos < src.length && src[pos] in '0'..'9') pos++
            }
            return JsonValue.Num(src.substring(start, pos))
        }
    }
}
