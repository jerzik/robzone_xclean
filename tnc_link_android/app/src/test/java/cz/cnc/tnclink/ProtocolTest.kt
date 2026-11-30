package cz.cnc.tnclink

import cz.cnc.tnclink.net.TcpLink
import cz.cnc.tnclink.proto.Ascii
import cz.cnc.tnclink.proto.BccMode
import cz.cnc.tnclink.proto.Lsv2Client
import cz.cnc.tnclink.proto.Lsv2SerialTransport
import cz.cnc.tnclink.proto.Lsv2TcpTransport
import cz.cnc.tnclink.proto.Telegram
import cz.cnc.tnclink.proto.TextTransfer
import cz.cnc.tnclink.proto.TextTransferOptions
import cz.cnc.tnclink.ui.MainViewModel
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.ServerSocket
import java.net.Socket
import kotlin.concurrent.thread

/** Spustí jednorázový TCP server (emulace ESP mostu + TNC) a vrátí port. */
private fun fakeServer(handler: (InputStream, OutputStream) -> Unit): Pair<Int, Thread> {
    val ss = ServerSocket(0)
    val t = thread(isDaemon = true) {
        ss.use { srv ->
            srv.accept().use { s: Socket ->
                runCatching { handler(s.getInputStream(), s.getOutputStream()) }
            }
        }
    }
    return ss.localPort to t
}

private fun cstr(s: String) = Lsv2Client.cstr(s)

class ProtocolTest {

    @Test
    fun tcpTelegramEncoding() {
        val enc = Lsv2TcpTransport.encode(Telegram("A_LG", cstr("FILE")))
        assertArrayEquals(byteArrayOf(0, 0, 0, 5, 'A'.code.toByte(), '_'.code.toByte(), 'L'.code.toByte(), 'G'.code.toByte(),
            'F'.code.toByte(), 'I'.code.toByte(), 'L'.code.toByte(), 'E'.code.toByte(), 0), enc)
    }

    @Test
    fun serialFrameStuffsDleAndComputesBcc() {
        val data = byteArrayOf(0x41, 0x10, 0x42)
        val f = Lsv2SerialTransport.frame(data, BccMode.STUFFED_WITH_DLE_ETX)
        // DLE STX A DLE DLE B DLE ETX BCC
        assertArrayEquals(byteArrayOf(0x10, 0x02, 0x41, 0x10, 0x10, 0x42, 0x10, 0x03, (0x41 xor 0x42 xor 0x10 xor 0x03).toByte()), f)
        val f2 = Lsv2SerialTransport.frame(data, BccMode.DATA_AND_ETX)
        assertEquals((0x41 xor 0x10 xor 0x42 xor 0x03).toByte(), f2.last())
        val f3 = Lsv2SerialTransport.frame(data, BccMode.NONE)
        assertEquals(0x03.toByte(), f3.last())
    }

    /** Hodnoty BCC odposlechnuté mezi TNCremo a TNC 426/430M (30.11.2026). */
    @Test
    fun bccMatchesTncremoCapture() {
        fun bcc(s: ByteArray) = Lsv2SerialTransport.frame(s, BccMode.DATA_AND_ETX).last().toInt() and 0xFF
        assertEquals(0x19, bcc("R_DR".toByteArray() + byteArrayOf(0x01)))
        assertEquals(0x0C, bcc("T_OK".toByteArray()))
        assertEquals(0x03, bcc("R_DI".toByteArray()))
        assertEquals(0x05, bcc(cstr("C_DCKUBA")))
        assertEquals('@'.code, bcc(cstr("A_LGINSPECT")))
        // výchozí režim nového profilu i transportu
        assertEquals(BccMode.DATA_AND_ETX, cz.cnc.tnclink.data.MachineProfile().bccMode)
        assertEquals(BccMode.DATA_AND_ETX, BccMode.entries.first())
    }

    @Test
    fun pathVariantsMatchTncremo() {
        // TNCremo: z TNC:\\KUBA do kořene posílá C_DC TNC:<NUL>, BCC '{'
        assertEquals("TNC:\\", Lsv2Client.parentPath("TNC:\\KUBA\\"))
        assertEquals("TNC:\\A\\", Lsv2Client.parentPath("TNC:\\A\\B"))
        assertEquals(null, Lsv2Client.parentPath("TNC:\\"))
        assertEquals(listOf("TNC:", "TNC:\\"), Lsv2Client.pathVariants("TNC:\\"))
        assertEquals(listOf("TNC:\\KUBA", "TNC:\\KUBA\\"), Lsv2Client.pathVariants("TNC:\\KUBA\\"))
        assertEquals('{'.code, Lsv2SerialTransport.frame(cstr("C_DCTNC:"), BccMode.DATA_AND_ETX).last().toInt())
    }

    @Test
    fun oldControlDirectoryAttributes() {
        fun entry(name: String, size: Int, attr: Int): ByteArray {
            val b = ByteArrayOutputStream()
            fun u32(v: Int) { b.write(v ushr 24); b.write(v ushr 16); b.write(v ushr 8); b.write(v) }
            u32(size); u32(0x5F000000); u32(attr); b.write(name.toByteArray()); b.write(0)
            return b.toByteArray()
        }
        assertTrue(Lsv2Client.isOldControl("TNC 426"))
        assertTrue(Lsv2Client.isOldControl("TNC430M"))
        assertTrue(Lsv2Client.isOldControl("iTNC530"))
        assertTrue(!Lsv2Client.isOldControl("TNC640"))
        assertTrue(!Lsv2Client.isOldControl("TNC 620"))

        // TNC 426: adresář má bit 0x40 (na novém TNC by to byl „chráněno“) a velikost 32 kB
        val kuba = Lsv2Client.decodeDirEntry(entry("KUBA", 32768, 0x40), oldControl = true)
        assertTrue(kuba.isDirectory); assertTrue(!kuba.isProtected); assertEquals(0L, kuba.size)
        // adresář bez bitu se pozná podle chybějící přípony
        assertTrue(Lsv2Client.decodeDirEntry(entry("MECHANIK", 32768, 0x00), oldControl = true).isDirectory)
        val prog = Lsv2Client.decodeDirEntry(entry("PART1.H", 1234, 0x20), oldControl = true)
        assertTrue(!prog.isDirectory); assertTrue(prog.isProtected); assertEquals(1234L, prog.size)
        // nové řízení: 0x20 = adresář, 0x40 = chráněno
        assertTrue(Lsv2Client.decodeDirEntry(entry("sub", 0, 0x20), oldControl = false).isDirectory)
        val p2 = Lsv2Client.decodeDirEntry(entry("A.H", 10, 0x40), oldControl = false)
        assertTrue(!p2.isDirectory); assertTrue(p2.isProtected)
    }

    @Test
    fun packedDirEntriesFromTnc426() {
        // výřez S_DR z odposlechu: $MDI.H (soubor), MMM (adresář 0x40)
        val b = byteArrayOf(0, 0, 3, 0x2C, 0x6B, 0x0D, 0x44, 0x72, 0, 0, 0, 2) + cstr("\$MDI.H") +
            byteArrayOf(0, 0, 0, 0, 0x58, 0x77, 0x69, 0xB8.toByte(), 0, 0, 0, 0x40) + cstr("MMM")
        val parts = Lsv2Client.splitPackedEntries(b)
        assertEquals(2, parts.size)
        val e = parts.map { Lsv2Client.decodeDirEntry(it, oldControl = true) }
        assertEquals("\$MDI.H", e[0].name); assertEquals(0x32CL, e[0].size); assertTrue(!e[0].isDirectory)
        assertEquals("MMM", e[1].name); assertTrue(e[1].isDirectory)
    }

    @Test
    fun currentDirectoryParsing() {
        val newer = ByteArray(164) + cstr("TNC:\\nc_prog\\")
        assertEquals("TNC:\\nc_prog\\", Lsv2Client.parseCurrentDirectory(newer))
        val old = byteArrayOf(0, 0, 0, 5) + cstr("TNC:\\KUBA\\")
        assertEquals("TNC:\\KUBA\\", Lsv2Client.parseCurrentDirectory(old))
        assertEquals("", Lsv2Client.parseCurrentDirectory(ByteArray(10)))
    }

    // ---------------- LSV-2 TCP proti emulovanému TNC ----------------

    private class FakeTncTcp(val inp: DataInputStream, val out: OutputStream) {
        val files = mutableMapOf("TNC:\\nc_prog\\PART1.H" to "0 BEGIN PGM PART1 MM\u00001 END PGM PART1 MM\u0000")
        var cwd = "TNC:\\nc_prog\\"
        val uploaded = ByteArrayOutputStream()
        var uploadName = ""

        fun send(cmd: String, payload: ByteArray = ByteArray(0)) {
            out.write(Lsv2TcpTransport.encode(Telegram(cmd, payload))); out.flush()
        }

        fun recv(): Telegram {
            val len = inp.readInt()
            val c = ByteArray(4); inp.readFully(c)
            val p = ByteArray(len); inp.readFully(p)
            return Telegram(String(c, Charsets.ISO_8859_1), p)
        }

        fun entry(name: String, size: Int, attr: Int): ByteArray {
            val b = ByteArrayOutputStream()
            fun u32(v: Int) { b.write(v ushr 24); b.write(v ushr 16); b.write(v ushr 8); b.write(v) }
            u32(size); u32(1_700_000_000); u32(attr); b.write(cstr(name))
            return b.toByteArray()
        }

        fun run() {
            while (true) {
                val t = recv()
                val arg = Lsv2Client.zstr(t.payload, 0)
                when (t.command) {
                    "A_LG", "A_LO", "C_CC" -> send("T_OK")
                    "R_VR" -> send("S_VR", "TNC640\u0000340590 08 SP1\u0000PLC 1.0\u0000OPT\u0000".toByteArray())
                    "R_PR" -> {
                        val p = ByteArray(120); p[98] = 0x04; p[99] = 0x00 // max block 1024
                        send("S_PR", p)
                    }
                    "C_DC" -> { cwd = arg.trimEnd('\\') + "\\"; send("T_OK") }
                    "R_DI" -> {
                        val p = ByteArray(164) + cstr(cwd)
                        send("S_DI", p)
                    }
                    "R_DR" -> {
                        if (t.payload[0].toInt() == 2) {
                            send("S_DR", entry("TNC:", 0, 0x10) + byteArrayOf(0))
                            check(recv().command == "T_OK"); send("T_FD")
                        } else {
                            send("S_DR", entry("PART1.H", 30, 0x02))
                            check(recv().command == "T_OK")
                            send("S_DR", entry("sub", 0, 0x20))
                            check(recv().command == "T_OK")
                            send("T_FD")
                        }
                    }
                    "R_FI" -> if (files.containsKey(arg)) send("S_FI", entry(arg, 1, 0)) else send("T_ER", byteArrayOf(1, 32))
                    "C_FD" -> { files.remove(arg); send("T_OK") }
                    "R_FL" -> {
                        val content = files[arg]!!.toByteArray(Charsets.ISO_8859_1)
                        send("S_FL", content.copyOfRange(0, 10)); check(recv().command == "T_OK")
                        send("S_FL", content.copyOfRange(10, content.size)); check(recv().command == "T_OK")
                        send("T_FD")
                    }
                    "C_FL" -> { uploadName = arg; send("T_OK") }
                    "S_FL" -> { uploaded.write(t.payload); send("T_OK") }
                    "T_FD" -> { files[uploadName] = uploaded.toString(Charsets.ISO_8859_1.name()); send("T_OK") }
                    else -> send("T_ER", byteArrayOf(1, 22))
                }
            }
        }
    }

    @Test
    fun lsv2TcpFileManagement() {
        var fake: FakeTncTcp? = null
        val (port, th) = fakeServer { i, o -> FakeTncTcp(DataInputStream(i), o).also { fake = it }.run() }
        val link = TcpLink("127.0.0.1", port)
        link.connect()
        val transport = Lsv2TcpTransport(link, 3000)
        val c = Lsv2Client(transport, negotiateBuffer = true)
        c.configure()
        assertEquals("TNC640", c.info.controlType)
        assertEquals(1024, transport.bufferSize)

        c.changeDirectory("TNC:\\nc_prog\\")
        assertEquals("TNC:\\nc_prog\\", c.currentDirectory())
        val list = c.listDirectory()
        assertEquals(listOf("PART1.H", "sub"), list.map { it.name })
        assertTrue(list[1].isDirectory)
        assertEquals(listOf("TNC:"), c.listDrives())

        val out = ByteArrayOutputStream()
        c.downloadFile("TNC:\\nc_prog\\PART1.H", out)
        assertEquals("0 BEGIN PGM PART1 MM\r\n1 END PGM PART1 MM\r\n", out.toString("ISO-8859-1"))

        val big = (1..300).joinToString("\r\n") { "$it L X+$it Y+0 F MAX" }
        c.uploadFile(ByteArrayInputStream(big.toByteArray()), "TNC:\\nc_prog\\PART1.H", overwrite = true)
        Thread.sleep(100)
        assertEquals(big, fake!!.files["TNC:\\nc_prog\\PART1.H"])
        link.close()
        th.join(1000)
    }

    // ---------------- LSV-2 sériově (DIN 66019) proti emulovanému TNC ----------------

    @Test
    fun lsv2SerialRoundTrip() {
        val (port, th) = fakeServer { i, o ->
            fun rd(): Int = i.read().also { check(it >= 0) }
            repeat(2) { round ->
                // příjem telegramu od klienta
                check(rd() == Ascii.ENQ)
                o.write(byteArrayOf(0x10, '0'.code.toByte())); o.flush()
                check(rd() == Ascii.DLE); check(rd() == Ascii.STX)
                val data = ByteArrayOutputStream()
                var bcc = 0
                while (true) {
                    val b = rd(); bcc = bcc xor b
                    if (b == Ascii.DLE) {
                        val c = rd(); bcc = bcc xor c
                        if (c == Ascii.ETX) break
                        data.write(c)
                    } else data.write(b)
                }
                val rxBcc = rd()
                check(rxBcc == bcc) { "BCC nesouhlasí" }
                if (round == 0) {
                    // první blok schválně odmítneme NAKem → klient musí opakovat
                    o.write(Ascii.NAK); o.flush()
                    check(rd() == Ascii.DLE); check(rd() == Ascii.STX)
                    while (true) { val b = rd(); if (b == Ascii.DLE && rd() == Ascii.ETX) break }
                    rd()
                }
                o.write(byteArrayOf(0x10, '1'.code.toByte())); o.flush()
                check(rd() == Ascii.EOT)
                // odpověď
                val reply = if (String(data.toByteArray(), 0, 4) == "A_LG") "T_OK".toByteArray()
                else "S_VR".toByteArray() + "iTNC530\u0000".toByteArray() + byteArrayOf(0x10, 0x20)
                o.write(Ascii.ENQ); o.flush()
                check(rd() == Ascii.DLE); check(rd() == '0'.code)
                o.write(Lsv2SerialTransport.frame(reply, BccMode.STUFFED_WITH_DLE_ETX)); o.flush()
                check(rd() == Ascii.DLE); check(rd() == '1'.code)
                o.write(Ascii.EOT); o.flush()
            }
        }
        val link = TcpLink("127.0.0.1", port)
        link.connect()
        val t = Lsv2SerialTransport(link, BccMode.STUFFED_WITH_DLE_ETX, 2000, 2000, 3, 5000)
        assertEquals("T_OK", t.exchange(Telegram("A_LG", cstr("INSPECT")))!!.command)
        val r = t.exchange(Telegram("R_VR"))!!
        assertEquals("S_VR", r.command)
        assertEquals(0x10.toByte(), r.payload[r.payload.size - 2]) // zdvojené DLE správně odstraněno
        link.close()
        th.join(1000)
    }

    /** TNC 426: při výpisu adresáře zopakuje ENQ, když DLE 0 nedorazí včas – klient musí odpovědět znovu. */
    @Test
    fun lsv2SerialRepeatedEnqIsAnsweredAgain() {
        val (port, th) = fakeServer { i, o ->
            fun rd(): Int = i.read().also { check(it >= 0) }
            check(rd() == Ascii.ENQ)
            o.write(byteArrayOf(0x10, '0'.code.toByte())); o.flush()
            while (true) { val b = rd(); if (b == Ascii.DLE && rd() == Ascii.ETX) break }
            rd()
            o.write(byteArrayOf(0x10, '1'.code.toByte())); o.flush()
            check(rd() == Ascii.EOT)
            // odpověď: ENQ, „nedostali“ jsme DLE 0 → znovu ENQ
            o.write(Ascii.ENQ); o.flush()
            check(rd() == Ascii.DLE); check(rd() == '0'.code)
            Thread.sleep(100)
            o.write(Ascii.ENQ); o.flush()
            check(rd() == Ascii.DLE); check(rd() == '0'.code)
            o.write(Lsv2SerialTransport.frame("T_FD".toByteArray(), BccMode.DATA_AND_ETX)); o.flush()
            check(rd() == Ascii.DLE); check(rd() == '1'.code)
            o.write(Ascii.EOT); o.flush()
        }
        val link = TcpLink("127.0.0.1", port)
        link.connect()
        val t = Lsv2SerialTransport(link, BccMode.DATA_AND_ETX, 2000, 2000, 3, 5000)
        assertEquals("T_FD", t.exchange(Telegram("T_OK"))!!.command)
        link.close()
        th.join(1000)
    }

    // ---------------- textový režim (EXT/ME) ----------------

    @Test
    fun textSendWaitsForDc1AndHonoursXoff() {
        val received = ByteArrayOutputStream()
        val (port, th) = fakeServer { i, o ->
            Thread.sleep(200)
            o.write(Ascii.DC1); o.flush() // TNC připraven
            var count = 0
            while (true) {
                val b = i.read()
                if (b < 0 || b == Ascii.ETX) break
                received.write(b)
                if (++count == 20) { // buffer TNC plný
                    o.write(Ascii.DC3); o.flush(); Thread.sleep(300); o.write(Ascii.DC1); o.flush()
                }
            }
        }
        val link = TcpLink("127.0.0.1", port); link.connect()
        val program = "0 BEGIN PGM TEST MM\n1 TOOL CALL 1 Z S3000\n2 L X+10 Y+10 R0 FMAX\n3 END PGM TEST MM\n"
        TextTransfer(link).send(program, TextTransferOptions(startTimeoutSec = 5))
        th.join(3000) // server skončí po ETX; teprve pak zavřít (jinak RST zahodí data)
        link.close()
        assertEquals(program.replace("\n", "\r\n"), received.toString("ISO-8859-1"))
    }

    @Test
    fun textReceiveUntilEtx() {
        val program = "%P1 G71 *\r\nN10 G00 X0 Y0 *\r\nN99999999 %P1 G71 *\r\n"
        val (port, th) = fakeServer { i, o ->
            // TNC (ME emulace) – posílá NUL dokud nepřijde DC1
            var gotDc1 = false
            while (!gotDc1) {
                o.write(0); o.flush()
                Thread.sleep(50)
                while (i.available() > 0) if (i.read() == Ascii.DC1) gotDc1 = true
            }
            o.write(program.toByteArray()); o.write(Ascii.ETX); o.flush()
            Thread.sleep(200)
        }
        val link = TcpLink("127.0.0.1", port); link.connect()
        val text = TextTransfer(link).receive(TextTransferOptions(startTimeoutSec = 5, sendDc1OnReceive = false))
        link.close(); th.join(2000)
        assertEquals(program, text)
        assertEquals("P1.I", TextTransfer.guessFileName(text))
        assertEquals("PART7.H", TextTransfer.guessFileName("0 BEGIN PGM PART7 MM\r\n"))
    }

    @Test
    fun helpers() {
        assertArrayEquals(byteArrayOf(0x11, 0x41, 0x0D, 0x03), MainViewModel.parseEscapes("<DC1>A\\r\\x03"))
        assertEquals("TNC:\\nc_prog\\A.H", MainViewModel.joinRemote("TNC:\\nc_prog\\", "A.H"))
        assertEquals("TNC:\\", MainViewModel.parentRemote("TNC:\\nc_prog\\"))
        assertEquals(null, MainViewModel.parentRemote("TNC:\\"))
    }
}

class ByteQueueTest {
    @Test
    fun putTakeTimeoutAndFail() {
        val q = cz.cnc.tnclink.net.ByteQueue(8)
        assertEquals(0, q.take(4, 20).size) // timeout
        q.put(byteArrayOf(1, 2, 3))
        assertArrayEquals(byteArrayOf(1, 2), q.take(2, 10))
        assertArrayEquals(byteArrayOf(3), q.take(10, 10))
        // přeplnění zahodí nejstarší
        q.put(ByteArray(10) { it.toByte() })
        assertTrue(q.overflowed)
        assertArrayEquals(ByteArray(8) { (it + 2).toByte() }, q.take(100, 10))
        // čekající čtení probudí data z jiného vlákna
        val t = thread { Thread.sleep(50); q.put(byteArrayOf(42)) }
        assertArrayEquals(byteArrayOf(42), q.take(1, 2000))
        t.join()
        q.fail(java.io.IOException("odpojeno"))
        try {
            q.take(1, 1000); org.junit.Assert.fail("čekána výjimka")
        } catch (_: java.io.IOException) {
        }
    }
}
