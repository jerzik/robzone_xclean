package cz.cnc.tnclink.net

import java.io.BufferedInputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException
import javax.net.SocketFactory

/** Směr přenosu pro monitor provozu. */
enum class Dir { TX, RX, INFO }

/** Posluchač, kterému se hlásí každý odeslaný / přijatý blok dat (pro záložku Log). */
fun interface TrafficListener {
    fun onTraffic(dir: Dir, data: ByteArray)
}

/**
 * TCP spojení na ESP RS232 most (transparentní "virtuální sériový port")
 * nebo přímo na ethernetové rozhraní TNC (LSV-2, port 19000).
 *
 * Všechny metody jsou blokující – volat z vlákna na pozadí (coroutine Dispatchers.IO).
 */
class TcpLink(
    private val host: String,
    private val port: Int,
    private val connectTimeoutMs: Int = 5000,
    var listener: TrafficListener? = null,
    /** Továrna socketů – na Androidu socket vázaný na WiFi síť (ESP AP bez internetu). */
    private val socketFactory: SocketFactory? = null,
) {
    private var socket: Socket? = null
    private var input: InputStream? = null
    private var output: OutputStream? = null

    val isConnected: Boolean
        get() = socket?.let { it.isConnected && !it.isClosed } == true

    @Throws(IOException::class)
    fun connect() {
        close()
        val s = socketFactory?.createSocket() ?: Socket()
        s.tcpNoDelay = true
        s.keepAlive = true
        s.connect(InetSocketAddress(host, port), connectTimeoutMs)
        socket = s
        input = BufferedInputStream(s.getInputStream(), 8192)
        output = s.getOutputStream()
        listener?.onTraffic(Dir.INFO, "Připojeno k $host:$port".toByteArray())
    }

    fun close() {
        val s = socket ?: return
        try {
            s.close()
        } catch (_: IOException) {
        }
        socket = null
        input = null
        output = null
        listener?.onTraffic(Dir.INFO, "Odpojeno".toByteArray())
    }

    @Throws(IOException::class)
    fun write(data: ByteArray, off: Int = 0, len: Int = data.size - off) {
        val out = output ?: throw IOException("Není připojeno")
        out.write(data, off, len)
        out.flush()
        listener?.onTraffic(Dir.TX, data.copyOfRange(off, off + len))
    }

    fun write(b: Int) = write(byteArrayOf(b.toByte()))

    /**
     * Přečte jeden bajt. Vrací -1 při vypršení [timeoutMs].
     * @throws IOException když spojení spadne.
     */
    @Throws(IOException::class)
    fun readByte(timeoutMs: Int): Int {
        val s = socket ?: throw IOException("Není připojeno")
        val inp = input ?: throw IOException("Není připojeno")
        s.soTimeout = timeoutMs.coerceAtLeast(1)
        return try {
            val b = inp.read()
            if (b < 0) throw IOException("Spojení ukončeno protistranou")
            listener?.onTraffic(Dir.RX, byteArrayOf(b.toByte()))
            b
        } catch (_: SocketTimeoutException) {
            -1
        }
    }

    /**
     * Přečte, co je k dispozici (min. 1 bajt), nebo vrátí prázdné pole při timeoutu.
     */
    @Throws(IOException::class)
    fun readSome(timeoutMs: Int, max: Int = 4096): ByteArray {
        val s = socket ?: throw IOException("Není připojeno")
        val inp = input ?: throw IOException("Není připojeno")
        s.soTimeout = timeoutMs.coerceAtLeast(1)
        val buf = ByteArray(max)
        return try {
            val n = inp.read(buf)
            if (n < 0) throw IOException("Spojení ukončeno protistranou")
            val res = buf.copyOf(n)
            listener?.onTraffic(Dir.RX, res)
            res
        } catch (_: SocketTimeoutException) {
            ByteArray(0)
        }
    }

    /** Přečte přesně [n] bajtů, jinak vyhodí výjimku (timeout platí pro každý dílčí read). */
    @Throws(IOException::class)
    fun readExactly(n: Int, timeoutMs: Int): ByteArray {
        val s = socket ?: throw IOException("Není připojeno")
        val inp = input ?: throw IOException("Není připojeno")
        s.soTimeout = timeoutMs.coerceAtLeast(1)
        val buf = ByteArray(n)
        var got = 0
        try {
            while (got < n) {
                val r = inp.read(buf, got, n - got)
                if (r < 0) throw IOException("Spojení ukončeno protistranou")
                got += r
            }
        } catch (e: SocketTimeoutException) {
            throw IOException("Timeout: přijato $got z $n bajtů", e)
        }
        listener?.onTraffic(Dir.RX, buf)
        return buf
    }

    /** Zahodí vše, co čeká ve vstupním bufferu. */
    @Throws(IOException::class)
    fun drain() {
        while (readSome(30).isNotEmpty()) { /* nic */ }
    }
}
