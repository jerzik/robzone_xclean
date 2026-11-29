package cz.cnc.tnclink.net

import java.io.IOException

/**
 * Obousměrné bajtové spojení s řízením – WiFi (TCP na ESP most / Ethernet TNC)
 * nebo USB kabel (převodník USB → RS-232 přes OTG).
 *
 * Všechny metody jsou blokující – volat z vlákna na pozadí.
 */
interface ByteLink {
    var listener: TrafficListener?
    val isConnected: Boolean
    /** Popis spojení pro log / stavový řádek. */
    val description: String

    @Throws(IOException::class)
    fun connect()

    fun close()

    @Throws(IOException::class)
    fun write(data: ByteArray, off: Int = 0, len: Int = data.size - off)

    @Throws(IOException::class)
    fun write(b: Int) = write(byteArrayOf(b.toByte()))

    /** Jeden bajt, nebo -1 při vypršení [timeoutMs]. */
    @Throws(IOException::class)
    fun readByte(timeoutMs: Int): Int

    /** Co je k dispozici (min. 1 bajt), nebo prázdné pole při timeoutu. */
    @Throws(IOException::class)
    fun readSome(timeoutMs: Int, max: Int = 4096): ByteArray

    /** Přesně [n] bajtů, jinak výjimka. */
    @Throws(IOException::class)
    fun readExactly(n: Int, timeoutMs: Int): ByteArray {
        val out = ByteArray(n)
        var got = 0
        while (got < n) {
            val chunk = readSome(timeoutMs, n - got)
            if (chunk.isEmpty()) throw IOException("Timeout: přijato $got z $n bajtů")
            chunk.copyInto(out, got)
            got += chunk.size
        }
        return out
    }

    /** Zahodí vše, co čeká ve vstupním bufferu. */
    @Throws(IOException::class)
    fun drain() {
        while (readSome(30).isNotEmpty()) { /* nic */ }
    }
}

/**
 * Vlákny bezpečná fronta přijatých bajtů (čtecí vlákno USB → protokol).
 * Čistá JVM třída – testovatelná bez Androidu.
 */
class ByteQueue(capacity: Int = 64 * 1024) {
    private val buf = ByteArray(capacity)
    private var head = 0
    private var size = 0
    private val lock = Object()
    @Volatile private var error: IOException? = null

    /** Vloží data; při přeplnění zahodí nejstarší (a nastaví [overflowed]). */
    fun put(data: ByteArray, len: Int = data.size) {
        synchronized(lock) {
            for (i in 0 until len) {
                if (size == buf.size) {
                    head = (head + 1) % buf.size; size--; overflowed = true
                }
                buf[(head + size) % buf.size] = data[i]
                size++
            }
            lock.notifyAll()
        }
    }

    @Volatile var overflowed = false

    /** Ukončí čekající čtení chybou (spojení spadlo). */
    fun fail(e: IOException) {
        synchronized(lock) { error = e; lock.notifyAll() }
    }

    fun clear() = synchronized(lock) { head = 0; size = 0; error = null; overflowed = false }

    /** Počká max. [timeoutMs] na data a vrátí až [max] bajtů (prázdné = timeout). */
    @Throws(IOException::class)
    fun take(max: Int, timeoutMs: Int): ByteArray {
        val deadline = System.currentTimeMillis() + timeoutMs
        synchronized(lock) {
            while (size == 0) {
                error?.let { throw it }
                val left = deadline - System.currentTimeMillis()
                if (left <= 0) return ByteArray(0)
                lock.wait(left)
            }
            val n = minOf(max, size)
            val out = ByteArray(n)
            for (i in 0 until n) out[i] = buf[(head + i) % buf.size]
            head = (head + n) % buf.size
            size -= n
            return out
        }
    }
}
