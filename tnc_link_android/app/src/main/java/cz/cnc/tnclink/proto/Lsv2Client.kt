package cz.cnc.tnclink.proto

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Položka adresáře na řízení. */
data class RemoteEntry(
    val name: String,
    val size: Long,
    val timestamp: Long,
    val attributes: Long,
    val isDirectory: Boolean,
    val isDrive: Boolean,
    val isProtected: Boolean,
    val isHidden: Boolean,
) {
    val dateText: String
        get() = if (timestamp <= 0) "" else
            SimpleDateFormat("dd.MM.yyyy HH:mm", Locale.getDefault()).format(Date(timestamp * 1000))
}

data class ControlInfo(
    val controlType: String = "",
    val ncVersion: String = "",
    val plcVersion: String = "",
    val maxBlockLength: Int = 256,
)

/**
 * Klient LSV-2 – stejné funkce, které TNCremo používá pro správu souborů:
 * přihlášení, výpis adresáře, změna adresáře, stažení / nahrání / smazání souboru.
 *
 * Telegramy a jejich obsah odpovídají open-source implementaci pyLSV2 (MIT).
 */
class Lsv2Client(
    private val transport: Lsv2Transport,
    /** Zkusit dohodnout větší buffer (C_CC SET_BUFxxxx) – jen u Ethernetu. */
    private val negotiateBuffer: Boolean,
    private val log: (String) -> Unit = {},
) {
    var info = ControlInfo()
        private set
    private var secureFileSend = false
    private val logins = mutableSetOf<String>()
    private var oldControl = false

    // ---------- nízká úroveň ----------

    private fun exchange(cmd: String, payload: ByteArray = ByteArray(0), wait: Boolean = true): Telegram? =
        transport.exchange(Telegram(cmd, payload), wait)

    /** Pošle příkaz a ověří očekávanou odpověď. Při T_ER vyhodí výjimku s popisem chyby. */
    private fun expect(cmd: String, payload: ByteArray, expected: String): Telegram {
        val r = exchange(cmd, payload) ?: throw Lsv2Exception("Bez odpovědi na $cmd")
        if (r.command == expected) return r
        if (r.command == "T_ER" || r.command == "T_BD") throw Lsv2Exception("$cmd: ${errorText(r.payload)}")
        throw Lsv2Exception("$cmd: neočekávaná odpověď ${r.command}")
    }

    private fun tryExpect(cmd: String, payload: ByteArray, expected: String): Telegram? =
        try {
            expect(cmd, payload, expected)
        } catch (e: Lsv2Exception) {
            log(e.message ?: "chyba")
            null
        }

    // ---------- spojení ----------

    /** Přihlásí INSPECT, načte verzi a parametry, dohodne buffer a přihlásí FILE. */
    @Throws(IOException::class)
    fun configure() {
        login("INSPECT")
        val type = tryExpect("R_VR", ByteArray(0), "S_VR")?.payload
        if (type != null) {
            val parts = splitZeroStrings(type)
            info = info.copy(
                controlType = parts.getOrElse(0) { "" },
                ncVersion = parts.getOrElse(1) { "" },
                plcVersion = parts.getOrElse(2) { "" },
            )
            oldControl = isOldControl(info.controlType)
            log("Řízení: ${info.controlType} NC: ${info.ncVersion}")
        }
        val pr = tryExpect("R_PR", ByteArray(0), "S_PR")?.payload
        if (pr != null && pr.size >= 100) {
            val maxBlock = u16(pr, 98)
            info = info.copy(maxBlockLength = maxBlock)
            log("Max. délka bloku: $maxBlock B")
        }
        if (negotiateBuffer) {
            val (size, code) = when {
                info.maxBlockLength >= 4096 -> 4096 to 7
                info.maxBlockLength >= 3072 -> 3072 to 6
                info.maxBlockLength >= 2048 -> 2048 to 5
                info.maxBlockLength >= 1024 -> 1024 to 3
                info.maxBlockLength >= 512 -> 512 to 4
                else -> 256 to -1
            }
            if (code > 0 && tryExpect("C_CC", u16be(code), "T_OK") != null) {
                transport.bufferSize = size
                log("Buffer nastaven na $size B")
            }
            secureFileSend = tryExpect("C_CC", u16be(19), "T_OK") != null
        }
        login("FILE")
    }

    /**
     * C_DC s jedním opakováním: když řízení vrátí T_ER 23 (chybí oprávnění),
     * znovu se přihlásí jako FILE a příkaz zopakuje.
     */
    private fun cd(path: String): Telegram? {
        val r = exchange("C_DC", cstr(path))
        if (r != null && r.command == "T_ER" && errorCode(r.payload) == 23) {
            log("C_DC $path: chybí oprávnění – znovu A_LG FILE")
            logins.remove("FILE")
            if (runCatching { login("FILE") }.isSuccess) return exchange("C_DC", cstr(path))
        }
        return r
    }

    private fun cdOk(path: String): Boolean {
        val r = cd(path) ?: return false
        if (r.command == "T_OK") return true
        log("C_DC $path: ${if (r.command == "T_ER" || r.command == "T_BD") errorText(r.payload) else r.command}")
        return false
    }

    @Throws(IOException::class)
    fun login(name: String, password: String = "") {
        if (name in logins) return
        val p = ByteArrayOutputStream()
        p.write(cstr(name))
        if (password.isNotEmpty()) p.write(cstr(password))
        expect("A_LG", p.toByteArray(), "T_OK")
        logins += name
        log("A_LG $name: T_OK")
    }

    fun logout() {
        try {
            exchange("A_LO", ByteArray(0))
        } catch (_: IOException) {
        }
        logins.clear()
    }

    // ---------- adresáře ----------

    /** Aktuální pracovní adresář řízení (např. TNC:\nc_prog\). */
    @Throws(IOException::class)
    fun currentDirectory(): String {
        val r = expect("R_DI", ByteArray(0), "S_DI").payload
        return parseCurrentDirectory(r)
    }

    /**
     * Změna adresáře na absolutní cestu. TNC 426 chce cestu bez koncového „\“,
     * kořen jako „TNC:“ (ověřeno odposlechem TNCremo: C_DC TNC:<NUL>). Zkouší proto
     * nejdřív tvar bez lomítka, pak s lomítkem.
     */
    @Throws(IOException::class)
    fun changeDirectory(path: String) {
        val variants = pathVariants(path)
        if (variants.isEmpty()) throw Lsv2Exception("C_DC: prázdná cesta")
        if (variants.none { cdOk(it) }) throw Lsv2Exception("Nelze přejít do $path")
    }

    /**
     * Zkusí vstoupit do podadresáře [name] v [currentDir]. Jako TNCremo nejdřív
     * holé relativní jméno (C_DC KUBA<NUL>), pak absolutní cestu.
     * @return true = řízení odpovědělo T_OK (položka je adresář)
     */
    @Throws(IOException::class)
    fun tryEnterDirectory(currentDir: String, name: String): Boolean {
        val candidates = linkedSetOf(name)
        if (currentDir.isNotEmpty()) {
            val abs = if (currentDir.endsWith("\\") || currentDir.endsWith(":")) currentDir + name else "$currentDir\\$name"
            candidates += abs
            candidates += "$abs\\"
        }
        return candidates.any { cdOk(it) }
    }

    /** O úroveň výš: absolutní cesta rodiče (kořen „TNC:“ jako TNCremo), jinak C_DC ..<NUL>. */
    @Throws(IOException::class)
    fun goUp(currentDir: String): Boolean {
        parentPath(currentDir)?.let { parent ->
            if (runCatching { changeDirectory(parent) }.isSuccess) return true
        }
        return cdOk("..")
    }

    /** Obsah aktuálního adresáře. */
    @Throws(IOException::class)
    fun listDirectory(): List<RemoteEntry> =
        if (oldControl) {
            // TNC 4xx: R_DR <SOH> (víc položek v jednom telegramu, jako TNCremo) – výrazně méně telegramů
            readDirBlocks(0x01).flatMap { splitPackedEntries(it) }.map { decodeEntry(it) }
        } else {
            readDirBlocks(0x00).map { decodeEntry(it) }
        }

    /** Seznam jednotek (TNC:, PLC:, …). TNC 4xx na R_DR 2 vrací obsah adresáře, proto tam nic. */
    @Throws(IOException::class)
    fun listDrives(): List<String> {
        if (oldControl) return emptyList()
        val blocks = readDirBlocks(0x02)
        val names = mutableListOf<String>()
        for (b in blocks) {
            var off = 0
            while (off + 16 < b.size) {
                val nameStart = off + 12
                var end = nameStart
                while (end < b.size && b[end].toInt() != 0) end++
                val n = String(b, nameStart, end - nameStart, Charsets.ISO_8859_1).trim()
                if (n.isNotEmpty()) names += n
                off = end + 1
                // zarovnání na sudou adresu
                if ((off - nameStart) % 2 != 0 && off < b.size && b[off].toInt() == 0) off++
            }
        }
        return names
    }

    private fun readDirBlocks(mode: Int): List<ByteArray> {
        val first = exchange("R_DR", byteArrayOf(mode.toByte())) ?: return emptyList()
        if (first.command == "T_ER") throw Lsv2Exception("R_DR: ${errorText(first.payload)}")
        val out = mutableListOf<ByteArray>()
        var r = first
        while (r.command == "S_DR") {
            out += r.payload
            r = exchange("T_OK") ?: break
        }
        if (r.command == "T_ER") throw Lsv2Exception("R_DR: ${errorText(r.payload)}")
        return out
    }

    private fun decodeEntry(d: ByteArray): RemoteEntry = decodeDirEntry(d, oldControl)

    @Throws(IOException::class)
    fun makeDirectory(path: String) {
        expect("C_DM", cstr(path.replace('/', '\\')), "T_OK")
    }

    @Throws(IOException::class)
    fun deleteFile(path: String) {
        expect("C_FD", cstr(path.replace('/', '\\')), "T_OK")
    }

    @Throws(IOException::class)
    fun deleteDirectory(path: String) {
        expect("C_DD", cstr(path.replace('/', '\\')), "T_OK")
    }

    @Throws(IOException::class)
    fun rename(from: String, to: String) {
        val p = ByteArrayOutputStream()
        p.write(cstr(from.replace('/', '\\')))
        p.write(cstr(to.replace('/', '\\')))
        expect("C_FR", p.toByteArray(), "T_OK")
    }

    /** Existuje soubor? (R_FI) */
    @Throws(IOException::class)
    fun fileExists(path: String): Boolean {
        val r = exchange("R_FI", cstr(path.replace('/', '\\'))) ?: return false
        return r.command == "S_FI"
    }

    // ---------- soubory ----------

    /**
     * Stáhne soubor z řízení do [out]. U textových souborů převede oddělovače
     * řádků (NUL) na CR LF – stejně jako TNCremo.
     * @return počet zapsaných bajtů
     */
    @Throws(IOException::class)
    fun downloadFile(remotePath: String, out: OutputStream, binary: Boolean = isBinary(remotePath), progress: (Long) -> Unit = {}): Long {
        val p = ByteArrayOutputStream()
        p.write(cstr(remotePath.replace('/', '\\')))
        p.write(if (binary) 0x01 else 0x00)
        var r = exchange("R_FL", p.toByteArray()) ?: throw Lsv2Exception("R_FL bez odpovědi")
        var total = 0L
        while (true) {
            when (r.command) {
                "S_FL" -> {
                    val chunk = if (binary) r.payload else nulToCrLf(r.payload)
                    out.write(chunk)
                    total += chunk.size
                    progress(total)
                    r = exchange("T_OK") ?: throw Lsv2Exception("Přenos přerušen")
                }
                "T_FD" -> return total
                "T_ER", "T_BD" -> throw Lsv2Exception("Čtení $remotePath: ${errorText(r.payload)}")
                else -> throw Lsv2Exception("Neočekávaná odpověď ${r.command}")
            }
        }
    }

    /**
     * Nahraje soubor na řízení. Pokud existuje a [overwrite], nejdřív ho smaže.
     */
    @Throws(IOException::class)
    fun uploadFile(
        input: InputStream,
        remotePath: String,
        overwrite: Boolean,
        binary: Boolean = isBinary(remotePath),
        progress: (Long) -> Unit = {},
    ) {
        val path = remotePath.replace('/', '\\')
        if (fileExists(path)) {
            if (overwrite) deleteFile(path) else throw Lsv2Exception("Soubor $path na řízení již existuje")
        }
        val p = ByteArrayOutputStream()
        p.write(cstr(path))
        p.write(if (binary) 0x01 else 0x00)
        expect("C_FL", p.toByteArray(), "T_OK")

        val chunkSize = (transport.bufferSize - 8 - 2).coerceAtLeast(16)
        val buf = ByteArray(chunkSize)
        var total = 0L
        while (true) {
            val n = readFully(input, buf)
            if (n <= 0) break
            val r = exchange("S_FL", buf.copyOf(n)) ?: throw Lsv2Exception("S_FL bez odpovědi")
            if (r.command != "T_OK") {
                if (r.command == "T_ER" || r.command == "T_BD") throw Lsv2Exception("Zápis: ${errorText(r.payload)}")
                throw Lsv2Exception("Zápis: neočekávaná odpověď ${r.command}")
            }
            total += n
            progress(total)
        }
        if (secureFileSend) {
            expect("T_FD", ByteArray(0), "T_OK")
        } else {
            exchange("T_FD", ByteArray(0), wait = false)
        }
    }

    // ---------- pomocné ----------

    companion object {
        /**
         * Řízení se „starým“ rozložením bitů atributů (adresář 0x40, chráněno 0x20):
         * TNC 4xx (426, 430, 410 …), iTNC 530 a starší. Novější TNC 128/320/620/640/TNC7
         * mají adresář 0x20, chráněno 0x40. Neznámý typ bereme jako starý.
         */
        fun isOldControl(controlType: String): Boolean {
            val t = controlType.replace(" ", "").uppercase()
            if (t.isEmpty()) return true
            val newGen = listOf("TNC128", "TNC320", "TNC620", "TNC640", "TNC7", "CNCPILOT", "MANUALPLUS")
                .any { t.startsWith(it) }
            return !newGen
        }

        /**
         * Rozdělí blok S_DR s více položkami za sebou (TNC 426, R_DR 1/2):
         * [velikost u32][čas u32][atributy u32][jméno NUL] bez zarovnání.
         */
        fun splitPackedEntries(b: ByteArray): List<ByteArray> {
            val out = mutableListOf<ByteArray>()
            var off = 0
            while (off + 13 <= b.size) {
                var end = off + 12
                while (end < b.size && b[end].toInt() != 0) end++
                if (end == off + 12) break // prázdné jméno = konec / výplň
                out += b.copyOfRange(off, minOf(end + 1, b.size))
                off = end + 1
            }
            return out
        }

        /**
         * Položka výpisu R_DR (S_DR): [velikost u32][čas u32][atributy u32][jméno NUL].
         * Adresář poznáme podle atributu; u starých řízení navíc podle toho, že
         * soubory na TNC mají vždy příponu (.H, .I, .T …), adresáře ne.
         */
        fun decodeDirEntry(d: ByteArray, oldControl: Boolean): RemoteEntry {
            val attrs = u32(d, 8)
            val name = if (d.size > 12) zstr(d, 12) else "?"
            val flagSubdir = if (oldControl) 0x40L else 0x20L
            val flagProtected = if (oldControl) 0x20L else 0x40L
            val isDrive = name.endsWith(":") || (!oldControl && attrs and 0x10L != 0L)
            val dirByAttr = attrs and flagSubdir != 0L
            val dirByName = oldControl && !isDrive && !name.contains('.') && name != "?"
            val isDir = dirByAttr || dirByName
            return RemoteEntry(
                name = name,
                size = if (isDir) 0 else u32(d, 0),
                timestamp = u32(d, 4),
                attributes = attrs,
                isDirectory = isDir,
                isDrive = isDrive,
                // u adresáře bit „chráněno“ neukazujeme (na starém TNC je to právě bit adresáře)
                isProtected = !isDir && attrs and flagProtected != 0L,
                isHidden = attrs and 0x08L != 0L,
            )
        }

        /**
         * Cesta z odpovědi S_DI. Nová řízení ji mají od bajtu 164; staré TNC 4xx
         * mají jiné rozložení, proto jinak hledáme první řetězec s „:\“.
         */
        fun parseCurrentDirectory(r: ByteArray): String {
            if (r.size > 164) {
                val p = zstr(r, 164)
                if (p.contains(':')) return p.replace('/', '\\')
            }
            val text = String(r, Charsets.ISO_8859_1)
            val m = Regex("[A-Za-z]{2,6}:[\\\\/][\\x20-\\x7E]*").find(text) ?: return ""
            return m.value.trim().replace('/', '\\')
        }

        /** Varianty zápisu cesty pro C_DC: bez koncového „\“ (kořen „TNC:“), pak s ním. */
        fun pathVariants(path: String): List<String> {
            val p = path.replace('/', '\\').trim()
            val bare = p.trimEnd('\\')
            if (bare.isEmpty()) return emptyList()
            return linkedSetOf(bare, "$bare\\").toList()
        }

        /** Rodič absolutní cesty: TNC:\\KUBA\\ → TNC:\\, TNC:\\A\\B → TNC:\\A\\; kořen → null. */
        fun parentPath(path: String): String? {
            val p = path.replace('/', '\\').trimEnd('\\')
            val idx = p.lastIndexOf('\\')
            if (idx < 0) return null
            return p.substring(0, idx + 1)
        }

        private val BIN_EXT = listOf(
            ".ads", ".bak", ".bck", ".bin", ".bmp", ".bmx", ".chm", ".cyc", ".cy%", ".dmp", ".dll",
            ".eak", ".elf", ".enc", ".exe", ".gds", ".gif", ".hbi", ".he", ".ioc", ".iocp", ".jpg",
            ".jpeg", ".map", ".mds", ".mo", ".omf", ".pdf", ".png", ".pyc", ".s", ".sds", ".sk",
            ".str", ".xml", ".xls", ".xrs", ".zip",
        )

        fun isBinary(name: String): Boolean = BIN_EXT.any { name.lowercase().endsWith(it) }

        fun cstr(s: String): ByteArray {
            val b = s.toByteArray(Charsets.ISO_8859_1)
            return b.copyOf(b.size + 1)
        }

        fun zstr(d: ByteArray, off: Int): String {
            var end = off
            while (end < d.size && d[end].toInt() != 0) end++
            return String(d, off, end - off, Charsets.ISO_8859_1).trim()
        }

        fun splitZeroStrings(d: ByteArray): List<String> =
            String(d, Charsets.ISO_8859_1).split('\u0000').map { it.trim() }.filter { it.isNotEmpty() }

        fun u32(d: ByteArray, off: Int): Long {
            if (off + 4 > d.size) return 0
            return ((d[off].toLong() and 0xFF) shl 24) or ((d[off + 1].toLong() and 0xFF) shl 16) or
                ((d[off + 2].toLong() and 0xFF) shl 8) or (d[off + 3].toLong() and 0xFF)
        }

        fun u16(d: ByteArray, off: Int): Int {
            if (off + 2 > d.size) return 0
            return ((d[off].toInt() and 0xFF) shl 8) or (d[off + 1].toInt() and 0xFF)
        }

        fun u16be(v: Int) = byteArrayOf((v ushr 8).toByte(), v.toByte())

        fun nulToCrLf(d: ByteArray): ByteArray {
            val out = ByteArrayOutputStream(d.size + 64)
            for (b in d) {
                if (b.toInt() == 0) {
                    out.write(Ascii.CR); out.write(Ascii.LF)
                } else out.write(b.toInt())
            }
            return out.toByteArray()
        }

        private fun readFully(input: InputStream, buf: ByteArray): Int {
            var got = 0
            while (got < buf.size) {
                val n = input.read(buf, got, buf.size - got)
                if (n < 0) break
                got += n
            }
            return got
        }

        fun errorCode(payload: ByteArray): Int = if (payload.size < 2) -1 else payload[1].toInt() and 0xFF

        fun errorText(payload: ByteArray): String {
            if (payload.size < 2) return "neznámá chyba"
            val code = payload[1].toInt() and 0xFF
            val text = when (code) {
                1 -> "timeout"
                2 -> "chybí ENQ"
                4 -> "chybný znak"
                5 -> "telegram příliš dlouhý"
                6 -> "chybné BCC"
                7 -> "chybí EOT"
                20 -> "chybný formát telegramu"
                21 -> "neočekávaný telegram"
                22 -> "neznámý telegram"
                23 -> "chybí oprávnění (login)"
                24 -> "chybný parametr"
                25 -> "přerušeno obsluhou"
                31 -> "chybný název souboru"
                32 -> "soubor neexistuje"
                33 -> "soubor nelze otevřít"
                34 -> "soubor již existuje"
                35 -> "nepovolený typ souboru"
                36 -> "soubor nelze smazat"
                37 -> "nelze vytvořit soubor"
                45 -> "soubor je používán (vybrán v provozu?)"
                47 -> "nelze změnit cestu"
                48 -> "nelze přejmenovat"
                49 -> "nepřihlášeno"
                53 -> "plná paměť"
                54 -> "adresář nelze smazat"
                55 -> "adresář neexistuje"
                56 -> "nevhodný provozní režim"
                59 -> "bez práva zápisu"
                else -> "kód $code"
            }
            return "$text (T_ER ${payload[0].toInt() and 0xFF}/$code)"
        }
    }
}
