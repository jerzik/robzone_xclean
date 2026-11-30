package cz.cnc.tnclink.proto

import cz.cnc.tnclink.net.Dir
import cz.cnc.tnclink.net.ByteLink
import java.io.ByteArrayOutputStream
import java.io.IOException

object Ascii {
    const val NUL = 0x00
    const val STX = 0x02
    const val ETX = 0x03
    const val EOT = 0x04
    const val ENQ = 0x05
    const val ACK = 0x06
    const val LF = 0x0A
    const val CR = 0x0D
    const val DLE = 0x10
    const val DC1 = 0x11 // XON
    const val DC2 = 0x12
    const val DC3 = 0x13 // XOFF
    const val NAK = 0x15
    const val ESC = 0x1B
}

class Lsv2Exception(message: String, cause: Throwable? = null) : IOException(message, cause)

/** Jeden LSV-2 telegram: 4znakový příkaz (A_LG, R_FL, S_FL, T_OK …) + data. */
class Telegram(val command: String, val payload: ByteArray = ByteArray(0)) {
    init {
        require(command.length == 4) { "LSV-2 příkaz musí mít 4 znaky: '$command'" }
    }

    override fun toString(): String = "$command[${payload.size}]"
}

/** Přenosová vrstva LSV-2 (TCP nebo sériová linka přes ESP most). */
interface Lsv2Transport {
    /** Maximální délka telegramu (vč. hlavičky), dohodnutá s řízením. */
    var bufferSize: Int

    /** Pošle telegram, a pokud [waitForResponse], vrátí odpověď řízení. */
    @Throws(IOException::class)
    fun exchange(tx: Telegram, waitForResponse: Boolean = true): Telegram?
}

/**
 * LSV-2 přes Ethernet (TNC s RJ45, port 19000):
 * [délka dat: uint32 BE][příkaz: 4 ASCII][data].
 * Formát ověřen podle open-source knihovny pyLSV2.
 */
class Lsv2TcpTransport(
    private val link: ByteLink,
    private val timeoutMs: Int = 15000,
) : Lsv2Transport {
    override var bufferSize: Int = 256

    override fun exchange(tx: Telegram, waitForResponse: Boolean): Telegram? {
        val frame = encode(tx)
        if (frame.size > bufferSize) {
            throw Lsv2Exception("Telegram ${tx.command} je delší (${frame.size} B) než buffer $bufferSize B")
        }
        link.write(frame)
        if (!waitForResponse) return null
        val header = link.readExactly(8, timeoutMs)
        val len = ((header[0].toInt() and 0xFF) shl 24) or
            ((header[1].toInt() and 0xFF) shl 16) or
            ((header[2].toInt() and 0xFF) shl 8) or
            (header[3].toInt() and 0xFF)
        if (len < 0 || len > 1_000_000) throw Lsv2Exception("Neplatná délka odpovědi $len")
        val cmd = String(header, 4, 4, Charsets.ISO_8859_1)
        val payload = if (len > 0) link.readExactly(len, timeoutMs) else ByteArray(0)
        return Telegram(cmd, payload)
    }

    companion object {
        fun encode(t: Telegram): ByteArray {
            val n = t.payload.size
            val out = ByteArray(8 + n)
            out[0] = (n ushr 24).toByte()
            out[1] = (n ushr 16).toByte()
            out[2] = (n ushr 8).toByte()
            out[3] = n.toByte()
            for (i in 0 until 4) out[4 + i] = t.command[i].code.toByte()
            t.payload.copyInto(out, 8)
            return out
        }
    }
}

/** Způsob výpočtu kontrolního znaku BCC u sériového LSV-2. */
enum class BccMode(val label: String) {
    /**
     * XOR nezdvojených datových bajtů (za DLE STX, bez DLE) a nakonec ETX.
     * Ověřeno odposlechem TNCremo ↔ TNC 426/430 (R_DR<SOH> → 0x19, T_OK → 0x0C).
     */
    DATA_AND_ETX("XOR data + ETX (TNCremo, výchozí)"),

    /** XOR všech vyslaných bajtů za DLE STX až po ETX včetně (vč. zdvojených DLE) – DIN 66019 / 3964R. */
    STUFFED_WITH_DLE_ETX("XOR data + DLE ETX (DIN 66019)"),

    /** Bez BCC. */
    NONE("Bez BCC"),
}

/**
 * LSV-2 po sériové lince (RS-232 TNC → ESP WiFi most → TCP).
 *
 * Rámování podle DIN 66019, na kterém LSV-2 staví:
 *  vysílač: ENQ                      přijímač: DLE '0'
 *  vysílač: DLE STX <data> DLE ETX BCC   přijímač: DLE '1'  (nebo NAK → opakovat)
 *  vysílač: EOT
 * DLE uvnitř dat se zdvojuje.
 *
 * Ověřeno odposlechem TNCremo ↔ TNC 426/430M (115200 8N1, bez handshake):
 * BCC = XOR dat bez DLE + ETX ([BccMode.DATA_AND_ETX]). Ostatní režimy BCC
 * zůstávají jako volba pro jiná řízení.
 */
class Lsv2SerialTransport(
    private val link: ByteLink,
    var bccMode: BccMode = BccMode.DATA_AND_ETX,
    private val t0BlockMs: Int = 10000, // LSV2TIME0 – příjem bloku STX..ETX
    private val t1AckMs: Int = 3000, // LSV2TIME1 – potvrzení ENQ / BCC
    private val retries: Int = 3,
    private val responseTimeoutMs: Int = 20000,
) : Lsv2Transport {
    override var bufferSize: Int = 256

    override fun exchange(tx: Telegram, waitForResponse: Boolean): Telegram? {
        val raw = ByteArray(4 + tx.payload.size)
        for (i in 0 until 4) raw[i] = tx.command[i].code.toByte()
        tx.payload.copyInto(raw, 4)
        if (raw.size > bufferSize) throw Lsv2Exception("Telegram ${tx.command} je delší než buffer $bufferSize B")
        sendBlock(raw)
        if (!waitForResponse) return null
        val rx = receiveBlock()
        if (rx.size < 4) throw Lsv2Exception("Odpověď kratší než 4 bajty")
        return Telegram(String(rx, 0, 4, Charsets.ISO_8859_1), rx.copyOfRange(4, rx.size))
    }

    private fun sendBlock(data: ByteArray) {
        // 1) ENQ → DLE '0'
        var ok = false
        for (attempt in 0 until retries) {
            link.write(Ascii.ENQ)
            if (expectDle('0'.code, t1AckMs)) {
                ok = true; break
            }
        }
        if (!ok) throw Lsv2Exception("Řízení neodpovědělo na ENQ (chybí DLE 0) – zkontrolujte rozhraní LSV-2, baud rate a kabel")

        // 2) blok → DLE '1'
        val frame = frame(data, bccMode)
        ok = false
        for (attempt in 0 until retries) {
            link.write(frame)
            val r = waitAck(t1AckMs)
            if (r == '1'.code) {
                ok = true; break
            }
        }
        if (!ok) throw Lsv2Exception("Řízení nepotvrdilo blok (NAK/timeout) – zkuste jiný režim BCC")

        // 3) EOT
        link.write(Ascii.EOT)
    }

    /** Vrátí znak za DLE ('0' / '1'), -2 pro NAK, -1 timeout. */
    private fun waitAck(timeoutMs: Int): Int {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            val b = link.readByte((deadline - System.currentTimeMillis()).toInt().coerceAtLeast(1))
            when (b) {
                -1 -> return -1
                Ascii.NAK -> return -2
                Ascii.DLE -> {
                    val c = link.readByte(t1AckMs)
                    if (c == '0'.code || c == '1'.code) return c
                }
            }
        }
        return -1
    }

    private fun expectDle(ch: Int, timeoutMs: Int): Boolean = waitAck(timeoutMs) == ch

    private fun receiveBlock(): ByteArray {
        // čekáme na ENQ od řízení
        val deadline = System.currentTimeMillis() + responseTimeoutMs
        while (true) {
            val left = (deadline - System.currentTimeMillis()).toInt()
            if (left <= 0) throw Lsv2Exception("Řízení neposlalo odpověď (ENQ) do ${responseTimeoutMs / 1000} s")
            val b = link.readByte(left)
            if (b == Ascii.ENQ) break
        }
        link.write(byteArrayOf(Ascii.DLE.toByte(), '0'.code.toByte()))

        for (attempt in 0 until retries) {
            val parsed = readFrame()
            if (parsed != null) {
                link.write(byteArrayOf(Ascii.DLE.toByte(), '1'.code.toByte()))
                // EOT (nepovinně čekáme)
                val deadlineEot = System.currentTimeMillis() + t1AckMs
                while (System.currentTimeMillis() < deadlineEot) {
                    val b = link.readByte(t1AckMs)
                    if (b == Ascii.EOT || b == -1) break
                }
                return parsed
            }
            link.write(Ascii.NAK)
        }
        throw Lsv2Exception("Opakovaně chybný blok od řízení (BCC)")
    }

    /** Načte DLE STX … DLE ETX BCC; vrací data, nebo null při chybě BCC. */
    private fun readFrame(): ByteArray? {
        // najdi DLE STX. Když řízení mezitím zopakuje ENQ (nedostalo naše DLE 0 včas),
        // odpovíme znovu DLE 0 a čekáme dál – TNC 426 to dělá u delších výpisů.
        var prev = -1
        var enqRepeats = 0
        while (true) {
            val b = link.readByte(t0BlockMs)
            if (b == -1) throw Lsv2Exception("Timeout při čekání na DLE STX")
            if (b == Ascii.ENQ && prev != Ascii.DLE) {
                if (++enqRepeats > 5) throw Lsv2Exception("Řízení opakuje ENQ, blok nepřichází")
                link.write(byteArrayOf(Ascii.DLE.toByte(), '0'.code.toByte()))
                prev = -1
                continue
            }
            if (prev == Ascii.DLE && b == Ascii.STX) break
            prev = b
        }
        val data = ByteArrayOutputStream()
        var bccStuffed = 0
        var bccData = 0
        while (true) {
            val b = link.readByte(t0BlockMs)
            if (b == -1) throw Lsv2Exception("Timeout uprostřed bloku")
            if (b == Ascii.DLE) {
                val c = link.readByte(t0BlockMs)
                if (c == -1) throw Lsv2Exception("Timeout uprostřed bloku")
                if (c == Ascii.DLE) {
                    data.write(Ascii.DLE)
                    bccStuffed = bccStuffed xor Ascii.DLE xor Ascii.DLE
                    bccData = bccData xor Ascii.DLE
                } else if (c == Ascii.ETX) {
                    bccStuffed = bccStuffed xor Ascii.DLE xor Ascii.ETX
                    bccData = bccData xor Ascii.ETX
                    break
                } else {
                    link.listener?.onTraffic(Dir.INFO, "Neočekávané DLE 0x%02X".format(c).toByteArray())
                }
            } else {
                data.write(b)
                bccStuffed = bccStuffed xor b
                bccData = bccData xor b
            }
        }
        if (bccMode != BccMode.NONE) {
            val bcc = link.readByte(t1AckMs)
            val expected = if (bccMode == BccMode.STUFFED_WITH_DLE_ETX) bccStuffed else bccData
            if (bcc != expected) {
                link.listener?.onTraffic(
                    Dir.INFO,
                    "BCC nesouhlasí: přijato 0x%02X, očekáváno 0x%02X".format(bcc, expected).toByteArray(),
                )
                return null
            }
        }
        return data.toByteArray()
    }

    companion object {
        fun frame(data: ByteArray, mode: BccMode): ByteArray {
            val out = ByteArrayOutputStream(data.size + 8)
            out.write(Ascii.DLE)
            out.write(Ascii.STX)
            var bccStuffed = 0
            var bccData = 0
            for (x in data) {
                val b = x.toInt() and 0xFF
                out.write(b)
                bccStuffed = bccStuffed xor b
                bccData = bccData xor b
                if (b == Ascii.DLE) {
                    out.write(b)
                    bccStuffed = bccStuffed xor b
                }
            }
            out.write(Ascii.DLE)
            out.write(Ascii.ETX)
            bccStuffed = bccStuffed xor Ascii.DLE xor Ascii.ETX
            bccData = bccData xor Ascii.ETX
            when (mode) {
                BccMode.STUFFED_WITH_DLE_ETX -> out.write(bccStuffed)
                BccMode.DATA_AND_ETX -> out.write(bccData)
                BccMode.NONE -> {}
            }
            return out.toByteArray()
        }
    }
}
