package cz.cnc.tnclink.proto

import cz.cnc.tnclink.net.Dir
import cz.cnc.tnclink.net.ByteLink
import java.io.ByteArrayOutputStream
import java.io.IOException

/** Konce řádků při odesílání textu na řízení. */
enum class LineEnding(val bytes: ByteArray, val label: String) {
    CRLF(byteArrayOf(0x0D, 0x0A), "CR LF"),
    LF(byteArrayOf(0x0A), "LF"),
    CR(byteArrayOf(0x0D), "CR"),
}

data class TextTransferOptions(
    /** Před odesláním čekat na DC1 (XON) z řízení – TNC ho pošle po spuštění „načíst“. */
    val waitForDc1: Boolean = true,
    /** Řídit se DC3/DC1 (XON/XOFF) během přenosu. */
    val xonXoff: Boolean = true,
    /** Na konec připojit ETX (0x03) – konec přenosu pro TNC (EXT/ME/FE režim). */
    val sendEtx: Boolean = true,
    val lineEnding: LineEnding = LineEnding.CRLF,
    /** Pauza mezi řádky (ms) – pro starší řízení bez handshaku. */
    val lineDelayMs: Int = 0,
    /** Max. čekání na první DC1 (s). */
    val startTimeoutSec: Int = 120,
    /** Při příjmu poslat DC1 jako výzvu (emulace ME 101 / FE). */
    val sendDc1OnReceive: Boolean = true,
    /** Příjem končí, když po dobu N s nic nepřijde (pokud nedorazí ETX). 0 = jen ETX. */
    val receiveIdleSec: Int = 10,
)

/**
 * Prostý textový přenos NC programu přes sériovou linku (TNC rozhraní v režimu
 * EXT1/EXT2, ME nebo „FE“ bez LSV-2) – přesně to, co dělá TNCremo / libovolný
 * DNC program v režimu „blokový přenos“:
 *
 *  Odeslání do TNC: TNC čeká na data → (DC1) → text programu → ETX
 *  Příjem z TNC:   (DC1 / NUL handshake) → text programu → ETX
 *
 * Řídicí znaky DC1/DC3 se interpretují jako XON/XOFF.
 */
class TextTransfer(private val link: ByteLink) {

    @Volatile
    var cancelled = false

    /** Normalizuje text na zvolené konce řádků, odstraní řídicí znaky, které by TNC rozhodily. */
    fun prepare(text: String, opt: TextTransferOptions): ByteArray {
        val out = ByteArrayOutputStream(text.length + 64)
        val lines = text.replace("\r\n", "\n").replace('\r', '\n').split('\n')
        val trimmed = if (lines.isNotEmpty() && lines.last().isEmpty()) lines.dropLast(1) else lines
        for (line in trimmed) {
            for (ch in line) {
                val c = ch.code
                if (c == Ascii.DC1 || c == Ascii.DC3 || c == Ascii.ETX || c == Ascii.ESC || c == 0) continue
                out.write(if (c < 256) c else '?'.code)
            }
            out.write(opt.lineEnding.bytes)
        }
        return out.toByteArray()
    }

    /**
     * Odešle program. [progress] dostává (odesláno, celkem).
     */
    @Throws(IOException::class)
    fun send(text: String, opt: TextTransferOptions, progress: (Int, Int) -> Unit = { _, _ -> }) {
        cancelled = false
        val data = prepare(text, opt)
        if (opt.waitForDc1) {
            info("Čekám na DC1 (XON) z řízení – spusťte na TNC načtení programu…")
            val deadline = System.currentTimeMillis() + opt.startTimeoutSec * 1000L
            while (true) {
                checkCancel()
                if (System.currentTimeMillis() > deadline) throw IOException("Řízení neposlalo DC1 do ${opt.startTimeoutSec} s")
                val b = link.readByte(250)
                if (b == Ascii.DC1) break
            }
        } else {
            link.drain()
        }
        info("Odesílám ${data.size} B")
        var paused = false
        var i = 0
        val chunk = 64
        while (i < data.size) {
            checkCancel()
            // zkontrolovat XOFF / XON bez blokování
            if (opt.xonXoff) {
                val incoming = link.readSome(if (paused) 200 else 1)
                for (b in incoming) {
                    when (b.toInt()) {
                        Ascii.DC3 -> paused = true
                        Ascii.DC1 -> paused = false
                        Ascii.ESC -> throw IOException("Řízení přerušilo přenos (ESC)")
                    }
                }
                if (paused) continue
            }
            var end = minOf(i + chunk, data.size)
            if (opt.lineDelayMs > 0) {
                // posílat po řádcích s prodlevou
                var j = i
                while (j < data.size && data[j].toInt() != Ascii.LF && data[j].toInt() != Ascii.CR) j++
                while (j < data.size && (data[j].toInt() == Ascii.LF || data[j].toInt() == Ascii.CR)) j++
                end = j
            }
            link.write(data, i, end - i)
            i = end
            progress(i, data.size)
            if (opt.lineDelayMs > 0) Thread.sleep(opt.lineDelayMs.toLong())
        }
        if (opt.sendEtx) link.write(Ascii.ETX)
        info("Odesláno.")
    }

    /**
     * Přijme program z řízení. Konec = ETX, nebo nečinnost [TextTransferOptions.receiveIdleSec].
     */
    @Throws(IOException::class)
    fun receive(opt: TextTransferOptions, progress: (Int) -> Unit = {}): String {
        cancelled = false
        link.drain()
        if (opt.sendDc1OnReceive) link.write(Ascii.DC1)
        info("Čekám na data – spusťte na TNC výstup programu…")
        val out = ByteArrayOutputStream()
        val startDeadline = System.currentTimeMillis() + opt.startTimeoutSec * 1000L
        var lastData = 0L
        var dc1Sent = opt.sendDc1OnReceive
        loop@ while (true) {
            checkCancel()
            val now = System.currentTimeMillis()
            if (out.size() == 0 && now > startDeadline) throw IOException("Řízení neposlalo data do ${opt.startTimeoutSec} s")
            if (out.size() > 0 && opt.receiveIdleSec > 0 && now - lastData > opt.receiveIdleSec * 1000L) {
                info("Konec příjmu (nečinnost ${opt.receiveIdleSec} s, bez ETX)")
                break
            }
            val buf = link.readSome(250)
            if (buf.isEmpty()) continue
            for (x in buf) {
                when (val b = x.toInt() and 0xFF) {
                    Ascii.ETX, Ascii.EOT -> {
                        info("Přijat ETX – konec programu")
                        break@loop
                    }
                    Ascii.NUL -> {
                        // ME / FE handshake: TNC posílá NUL a čeká na DC1
                        if (!dc1Sent || out.size() == 0) {
                            link.write(Ascii.DC1); dc1Sent = true
                        }
                    }
                    Ascii.DC1, Ascii.DC3, Ascii.DC2, Ascii.STX -> {}
                    Ascii.ESC -> throw IOException("Řízení přerušilo přenos (ESC)")
                    else -> out.write(b)
                }
            }
            lastData = System.currentTimeMillis()
            progress(out.size())
        }
        return String(out.toByteArray(), Charsets.ISO_8859_1)
    }

    private fun checkCancel() {
        if (cancelled) throw IOException("Přenos zrušen")
    }

    private fun info(s: String) = link.listener?.onTraffic(Dir.INFO, s.toByteArray())

    companion object {
        private val KLARTEXT_BEGIN = Regex("""^\s*0\s+BEGIN\s+PGM\s+(\S+)\s+(MM|INCH)""", RegexOption.IGNORE_CASE)
        private val ISO_BEGIN = Regex("""^\s*%(\S+)\s+G7[01]""", RegexOption.IGNORE_CASE)

        /** Pokusí se zjistit jméno programu z první řádky (Klartext .H nebo DIN/ISO .I). */
        fun guessFileName(text: String): String? {
            val first = text.lineSequence().firstOrNull { it.isNotBlank() } ?: return null
            KLARTEXT_BEGIN.find(first)?.let { return it.groupValues[1] + ".H" }
            ISO_BEGIN.find(first)?.let { return it.groupValues[1] + ".I" }
            return null
        }
    }
}
