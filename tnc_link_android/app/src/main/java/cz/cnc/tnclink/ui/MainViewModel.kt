package cz.cnc.tnclink.ui

import android.app.Application
import androidx.documentfile.provider.DocumentFile
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import cz.cnc.tnclink.data.LocalEntry
import cz.cnc.tnclink.data.LinkType
import cz.cnc.tnclink.data.LocalFolder
import cz.cnc.tnclink.data.MachineProfile
import cz.cnc.tnclink.data.ProfileStore
import cz.cnc.tnclink.data.Protocol
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import cz.cnc.tnclink.net.ByteLink
import cz.cnc.tnclink.net.Dir
import cz.cnc.tnclink.net.TcpLink
import cz.cnc.tnclink.net.TrafficListener
import cz.cnc.tnclink.net.UsbSerialFinder
import cz.cnc.tnclink.net.UsbSerialInfo
import cz.cnc.tnclink.net.UsbSerialLink
import cz.cnc.tnclink.proto.ControlInfo
import cz.cnc.tnclink.proto.Lsv2Client
import cz.cnc.tnclink.proto.Lsv2Exception
import cz.cnc.tnclink.proto.Lsv2SerialTransport
import cz.cnc.tnclink.proto.Lsv2TcpTransport
import cz.cnc.tnclink.proto.RemoteEntry
import cz.cnc.tnclink.proto.TextTransfer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import javax.net.SocketFactory

enum class ConnState { DISCONNECTED, CONNECTING, CONNECTED }

class LogLine(val dir: Dir, val time: Long) {
    val data = ByteArrayOutputStream()
}

data class UiState(
    val profiles: List<MachineProfile> = emptyList(),
    val selectedId: String? = null,
    val conn: ConnState = ConnState.DISCONNECTED,
    val busy: Boolean = false,
    val status: String = "",
    val progress: Float? = null,
    val control: ControlInfo? = null,
    val remotePath: String = "",
    val remoteEntries: List<RemoteEntry> = emptyList(),
    val drives: List<String> = emptyList(),
    val folderName: String? = null,
    val localEntries: List<LocalEntry> = emptyList(),
    val log: List<LogLine> = emptyList(),
    val hexLog: Boolean = false,
    val usbDevices: List<UsbSerialInfo> = emptyList(),
    val linkDescription: String = "",
) {
    val profile: MachineProfile? get() = profiles.firstOrNull { it.id == selectedId } ?: profiles.firstOrNull()
}

class MainViewModel(app: Application) : AndroidViewModel(app) {
    private val store = ProfileStore(app)
    private val _ui = MutableStateFlow(UiState())
    val ui: StateFlow<UiState> = _ui.asStateFlow()

    private val ioLock = Mutex()
    private var link: ByteLink? = null
    private var lsv2: Lsv2Client? = null
    private var text: TextTransfer? = null
    private var folder: LocalFolder? = null
    private var currentJob: Job? = null

    // --- log s agregací (jinak by každý bajt byl samostatný řádek) ---
    private val logLines = ArrayDeque<LogLine>()
    @Volatile private var logDirty = false

    private val traffic = TrafficListener { dir, data ->
        synchronized(logLines) {
            val last = logLines.lastOrNull()
            val now = System.currentTimeMillis()
            if (dir != Dir.INFO && last != null && last.dir == dir && last.data.size() < 512 && now - last.time < 1000) {
                last.data.write(data)
            } else {
                val l = LogLine(dir, now)
                l.data.write(data)
                logLines.addLast(l)
                while (logLines.size > 3000) logLines.removeFirst()
            }
            logDirty = true
        }
    }

    init {
        val profiles = store.load()
        _ui.value = UiState(profiles = profiles, selectedId = store.selectedId ?: profiles.first().id)
        store.folderUri?.let { runCatching { openFolder(Uri.parse(it)) } }
        viewModelScope.launch {
            while (true) {
                delay(250)
                if (logDirty) {
                    logDirty = false
                    val snap = synchronized(logLines) { logLines.toList() }
                    _ui.update { it.copy(log = snap) }
                }
            }
        }
    }

    private fun info(msg: String) = traffic.onTraffic(Dir.INFO, msg.toByteArray())

    // ---------------- USB ----------------

    private val usbReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            refreshUsb()
            val dev = IntentCompat.getParcelableExtra(intent, UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
            val current = link as? UsbSerialLink
            if (intent.action == UsbManager.ACTION_USB_DEVICE_DETACHED && current != null &&
                (dev == null || dev.deviceName == current.deviceName)
            ) {
                disconnect()
                status("USB převodník odpojen")
            } else if (intent.action == UsbManager.ACTION_USB_DEVICE_ATTACHED) {
                info("USB převodník připojen")
            }
        }
    }

    init {
        refreshUsb()
        // systémové broadcasty o připojení/odpojení USB (posílá je systém, proto EXPORTED)
        ContextCompat.registerReceiver(
            app, usbReceiver,
            IntentFilter().apply {
                addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
                addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
            },
            ContextCompat.RECEIVER_EXPORTED,
        )
    }

    fun refreshUsb() {
        val list = runCatching { UsbSerialFinder.list(getApplication()) }.getOrDefault(emptyList())
        _ui.update { it.copy(usbDevices = list) }
    }

    private suspend fun openUsbLink(p: MachineProfile): ByteLink {
        val app = getApplication<Application>()
        val devices = UsbSerialFinder.list(app)
        _ui.update { it.copy(usbDevices = devices) }
        if (devices.isEmpty()) {
            throw IllegalStateException("Nenalezen USB převodník – zkontrolujte OTG redukci a kabel")
        }
        val dev = devices.firstOrNull { it.key == p.usbKey } ?: devices.first()
        if (!UsbSerialFinder.requestPermission(app, dev.device)) {
            throw IllegalStateException("Přístup k USB zařízení nebyl povolen")
        }
        return UsbSerialLink(app, dev, p.serial, traffic)
    }

    private fun status(msg: String) {
        _ui.update { it.copy(status = msg) }
        info(msg)
    }

    // ---------------- profily ----------------

    fun selectProfile(id: String) {
        if (_ui.value.conn != ConnState.DISCONNECTED) disconnect()
        store.selectedId = id
        _ui.update { it.copy(selectedId = id) }
    }

    fun saveProfile(p: MachineProfile) {
        val list = _ui.value.profiles.toMutableList()
        val idx = list.indexOfFirst { it.id == p.id }
        if (idx >= 0) list[idx] = p else list += p
        store.save(list)
        _ui.update { it.copy(profiles = list, selectedId = it.selectedId ?: p.id) }
    }

    fun deleteProfile(id: String) {
        val list = _ui.value.profiles.filterNot { it.id == id }.ifEmpty { listOf(MachineProfile()) }
        store.save(list)
        _ui.update { it.copy(profiles = list, selectedId = if (it.selectedId == id) list.first().id else it.selectedId) }
    }

    // ---------------- spojení ----------------

    /** Socket vázaný na WiFi – jinak Android při AP ESP bez internetu posílá data přes mobilní data. */
    private fun wifiSocketFactory(): SocketFactory? {
        val cm = getApplication<Application>().getSystemService(ConnectivityManager::class.java) ?: return null
        @Suppress("DEPRECATION")
        val net = cm.allNetworks.firstOrNull {
            cm.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
        } ?: return null
        return net.socketFactory
    }

    fun connect() {
        val p = _ui.value.profile ?: return
        if (_ui.value.conn != ConnState.DISCONNECTED) return
        _ui.update { it.copy(conn = ConnState.CONNECTING, status = "Připojuji ${p.connectionText}…") }
        launchIo {
            if (p.link == LinkType.USB && p.protocol == Protocol.LSV2_TCP) {
                _ui.update { it.copy(conn = ConnState.DISCONNECTED) }
                throw IllegalStateException("LSV-2 Ethernet nejde přes USB kabel – zvolte Text nebo LSV-2 sériově")
            }
            val l: ByteLink = try {
                if (p.link == LinkType.USB) openUsbLink(p) else TcpLink(p.host, p.port, 5000, traffic, wifiSocketFactory())
            } catch (e: Exception) {
                _ui.update { it.copy(conn = ConnState.DISCONNECTED) }
                throw e
            }
            try {
                l.connect()
                link = l
                _ui.update { it.copy(linkDescription = l.description) }
                when (p.protocol) {
                    Protocol.TEXT -> {
                        text = TextTransfer(l)
                        _ui.update { it.copy(conn = ConnState.CONNECTED, status = "Připojeno (${l.description}) – textový režim") }
                    }
                    Protocol.LSV2_TCP, Protocol.LSV2_SERIAL -> {
                        val transport = if (p.protocol == Protocol.LSV2_TCP) Lsv2TcpTransport(l)
                        else Lsv2SerialTransport(l, p.bccMode)
                        val c = Lsv2Client(transport, negotiateBuffer = p.protocol == Protocol.LSV2_TCP, log = ::info)
                        c.configure()
                        lsv2 = c
                        _ui.update { it.copy(conn = ConnState.CONNECTED, control = c.info, status = "Připojeno: ${c.info.controlType}") }
                        val drives = runCatching { c.listDrives() }.getOrDefault(emptyList())
                        _ui.update { it.copy(drives = drives) }
                        val start = p.startDir.ifBlank { "TNC:\\" }
                        if (runCatching { c.changeDirectory(start) }.isSuccess) _ui.update { it.copy(remotePath = start) }
                        refreshRemoteLocked()
                    }
                }
            } catch (e: Exception) {
                l.close()
                link = null; lsv2 = null; text = null
                _ui.update { it.copy(conn = ConnState.DISCONNECTED) }
                throw e
            }
        }
    }

    fun disconnect() {
        text?.cancelled = true
        currentJob?.cancel()
        val l = link
        val c = lsv2
        link = null; lsv2 = null; text = null
        viewModelScope.launch(Dispatchers.IO) {
            runCatching { c?.logout() }
            l?.close()
        }
        _ui.update {
            it.copy(conn = ConnState.DISCONNECTED, busy = false, progress = null, control = null, linkDescription = "",
                remoteEntries = emptyList(), remotePath = "", drives = emptyList(), status = "Odpojeno")
        }
    }

    fun cancel() {
        text?.cancelled = true
        status("Ruším…")
    }

    private fun launchIo(block: suspend () -> Unit) {
        currentJob = viewModelScope.launch(Dispatchers.IO) {
            ioLock.withLock {
                _ui.update { it.copy(busy = true) }
                try {
                    block()
                } catch (e: Exception) {
                    status("Chyba: ${e.message ?: e.javaClass.simpleName}")
                    if (link?.isConnected != true && _ui.value.conn == ConnState.CONNECTED) {
                        _ui.update { it.copy(conn = ConnState.DISCONNECTED) }
                    }
                } finally {
                    _ui.update { it.copy(busy = false, progress = null) }
                }
            }
        }
    }

    // ---------------- LSV-2: soubory na řízení ----------------

    fun refreshRemote() = launchIo { refreshRemoteLocked() }

    private fun refreshRemoteLocked() {
        val c = lsv2 ?: return
        val path = runCatching { c.currentDirectory() }.getOrDefault("").ifEmpty { _ui.value.remotePath }
        val entries = c.listDirectory()
            .filter { it.name != "." && it.name != ".." && !it.isHidden }
            .sortedWith(compareBy<RemoteEntry>({ !it.isDirectory }, { it.name.lowercase() }))
        _ui.update { it.copy(remotePath = path, remoteEntries = entries) }
    }

    /**
     * Ťuknutí na položku: zkusí do ní vstoupit (C_DC). Když řízení odpoví T_OK,
     * je to adresář; jinak se zavolá [onFile] (zobrazí menu souboru).
     */
    fun openRemote(entry: RemoteEntry, onFile: () -> Unit = {}) = launchIo {
        val c = lsv2 ?: return@launchIo
        val cwd = _ui.value.remotePath
        if (c.tryEnterDirectory(cwd, entry.name)) {
            val known = runCatching { c.currentDirectory() }.getOrDefault("")
            _ui.update { it.copy(remotePath = known.ifEmpty { joinRemote(cwd, entry.name) + "\\" }) }
            refreshRemoteLocked()
        } else {
            if (entry.isDirectory) status("Adresář ${entry.name} nelze otevřít")
            withContext(Dispatchers.Main) { onFile() }
        }
    }

    fun goRemote(path: String) = launchIo {
        val c = lsv2 ?: return@launchIo
        c.changeDirectory(path)
        _ui.update { it.copy(remotePath = path) }
        refreshRemoteLocked()
    }

    fun upRemote() = launchIo {
        val c = lsv2 ?: return@launchIo
        val cwd = _ui.value.remotePath
        if (!c.goUp(cwd)) throw IllegalStateException("Nelze přejít o úroveň výš")
        val known = runCatching { c.currentDirectory() }.getOrDefault("")
        _ui.update { it.copy(remotePath = known.ifEmpty { parentRemote(cwd) ?: cwd }) }
        refreshRemoteLocked()
    }

    fun download(entry: RemoteEntry) = if (entry.isDirectory) downloadMany(listOf(entry)) else launchIo {
        val c = lsv2 ?: return@launchIo
        val f = folder ?: throw IllegalStateException("Nejdřív vyberte složku v telefonu")
        val remote = joinRemote(_ui.value.remotePath, entry.name)
        status("Stahuji $remote…")
        f.create(entry.name).use { out ->
            c.downloadFile(remote, out) { n ->
                if (entry.size > 0) _ui.update { it.copy(progress = (n.toFloat() / entry.size).coerceIn(0f, 1f)) }
            }
        }
        status("Staženo: ${entry.name}")
        refreshLocalLocked()
    }

    /**
     * Stáhne vybrané položky z aktuálního adresáře TNC. Adresáře rekurzivně –
     * v telefonu vznikne stejnojmenná podsložka.
     */
    fun downloadMany(entries: List<RemoteEntry>) = launchIo {
        val c = lsv2 ?: return@launchIo
        val f = folder ?: throw IllegalStateException("Nejdřív vyberte složku v telefonu")
        val cwd = _ui.value.remotePath
        val failed = mutableListOf<String>()
        var count = 0
        try {
            for (e in entries) count += downloadEntry(c, f, f.rootDir, cwd, e, failed)
        } finally {
            if (cwd.isNotEmpty()) runCatching { c.changeDirectory(cwd) }
        }
        status("Staženo souborů: $count" + if (failed.isNotEmpty()) " · nepodařilo se: ${failed.joinToString(", ")}" else "")
        refreshLocalLocked()
    }

    private fun downloadEntry(
        c: Lsv2Client, f: LocalFolder, dir: DocumentFile, remoteDir: String, e: RemoteEntry, failed: MutableList<String>,
    ): Int {
        if (e.isDirectory) {
            if (!c.tryEnterDirectory(remoteDir, e.name)) {
                failed += e.name; return 0
            }
            val path = runCatching { c.currentDirectory() }.getOrDefault("")
                .ifEmpty { joinRemote(remoteDir, e.name) + "\\" }
            val children = c.listDirectory().filter { it.name != "." && it.name != ".." && !it.isHidden }
            val sub = f.subdir(dir, e.name)
            var n = 0
            for (ch in children) n += downloadEntry(c, f, sub, path, ch, failed)
            c.changeDirectory(remoteDir)
            return n
        }
        val remote = joinRemote(remoteDir, e.name)
        status("Stahuji $remote…")
        return try {
            f.create(e.name, dir).use { out ->
                c.downloadFile(remote, out) { n ->
                    if (e.size > 0) _ui.update { it.copy(progress = (n.toFloat() / e.size).coerceIn(0f, 1f)) }
                }
            }
            1
        } catch (ex: Lsv2Exception) {
            info("${e.name}: ${ex.message}")
            failed += e.name
            0
        }
    }

    /** Odešle vybrané soubory z telefonu do aktuálního adresáře TNC. Existující přepíše jen při [overwrite]. */
    fun uploadMany(entries: List<LocalEntry>, overwrite: Boolean) = launchIo {
        val c = lsv2 ?: return@launchIo
        val f = folder ?: return@launchIo
        val cwd = _ui.value.remotePath
        val skipped = mutableListOf<String>()
        var count = 0
        for ((i, e) in entries.withIndex()) {
            val remote = joinRemote(cwd, e.name)
            status("Odesílám ${i + 1}/${entries.size}: ${e.name}…")
            try {
                f.open(e.uri).use { input ->
                    c.uploadFile(input, remote, overwrite) { n ->
                        if (e.size > 0) _ui.update { it.copy(progress = (n.toFloat() / e.size).coerceIn(0f, 1f)) }
                    }
                }
                count++
            } catch (ex: Lsv2Exception) {
                info("${e.name}: ${ex.message}")
                skipped += e.name
            }
        }
        status("Odesláno souborů: $count" + if (skipped.isNotEmpty()) " · přeskočeno: ${skipped.joinToString(", ")}" else "")
        refreshRemoteLocked()
    }

    fun upload(entry: LocalEntry, overwrite: Boolean) = launchIo {
        val c = lsv2 ?: return@launchIo
        val f = folder ?: return@launchIo
        val remote = joinRemote(_ui.value.remotePath, entry.name)
        status("Odesílám ${entry.name} → $remote…")
        f.open(entry.uri).use { input ->
            c.uploadFile(input, remote, overwrite) { n ->
                if (entry.size > 0) _ui.update { it.copy(progress = (n.toFloat() / entry.size).coerceIn(0f, 1f)) }
            }
        }
        status("Odesláno: ${entry.name}")
        refreshRemoteLocked()
    }

    fun deleteRemote(entry: RemoteEntry) = launchIo {
        val c = lsv2 ?: return@launchIo
        val path = joinRemote(_ui.value.remotePath, entry.name)
        if (entry.isDirectory) c.deleteDirectory(path) else c.deleteFile(path)
        status("Smazáno: ${entry.name}")
        refreshRemoteLocked()
    }

    fun mkdirRemote(name: String) = launchIo {
        val c = lsv2 ?: return@launchIo
        c.makeDirectory(joinRemote(_ui.value.remotePath, name))
        refreshRemoteLocked()
    }

    // ---------------- textový přenos (EXT/ME) ----------------

    fun sendText(entry: LocalEntry) = launchIo {
        val t = text ?: throw IllegalStateException("Textový přenos vyžaduje profil v režimu Text")
        val f = folder ?: return@launchIo
        val p = _ui.value.profile ?: return@launchIo
        val content = f.readText(entry.uri)
        status("Odesílám ${entry.name}…")
        t.send(content, p.text) { sent, total ->
            _ui.update { it.copy(progress = sent.toFloat() / total.coerceAtLeast(1)) }
        }
        status("Odesláno: ${entry.name}")
    }

    fun receiveText(fileNameHint: String) = launchIo {
        val t = text ?: throw IllegalStateException("Textový přenos vyžaduje profil v režimu Text")
        val f = folder ?: throw IllegalStateException("Nejdřív vyberte složku v telefonu")
        val p = _ui.value.profile ?: return@launchIo
        status("Čekám na program z TNC…")
        val content = t.receive(p.text) { n -> _ui.update { it.copy(status = "Přijato $n B…") } }
        if (content.isBlank()) throw IllegalStateException("Nepřišla žádná data")
        var name = fileNameHint.trim().ifEmpty { TextTransfer.guessFileName(content) ?: "PRIJEM.H" }
        if (f.exists(name)) {
            val base = name.substringBeforeLast('.')
            val ext = name.substringAfterLast('.', "")
            var i = 1
            while (f.exists("${base}_$i${if (ext.isNotEmpty()) ".$ext" else ""}")) i++
            name = "${base}_$i${if (ext.isNotEmpty()) ".$ext" else ""}"
        }
        f.writeText(name, content)
        status("Uloženo: $name (${content.length} B)")
        refreshLocalLocked()
    }

    // ---------------- terminál ----------------

    /** Odešle text; podporuje \r \n \xHH a <DC1> <DC3> <ETX> <ENQ> <EOT> <DLE> <STX>. */
    fun terminalSend(raw: String) = viewModelScope.launch(Dispatchers.IO) {
        val l = link ?: return@launch status("Není připojeno")
        runCatching { l.write(parseEscapes(raw)) }.onFailure { status("Chyba: ${it.message}") }
    }

    /** Při textovém režimu/nečinnosti zobrazí příchozí data v logu. */
    fun terminalPoll() = viewModelScope.launch(Dispatchers.IO) {
        if (ioLock.isLocked) return@launch
        ioLock.withLock {
            val l = link ?: return@withLock
            runCatching { l.readSome(50) }
        }
    }

    fun clearLog() {
        synchronized(logLines) { logLines.clear() }
        _ui.update { it.copy(log = emptyList()) }
    }

    fun toggleHex() = _ui.update { it.copy(hexLog = !it.hexLog) }

    fun logAsText(): String = synchronized(logLines) {
        logLines.joinToString("\n") { formatLogLine(it, _ui.value.hexLog) }
    }

    // ---------------- složka v telefonu ----------------

    fun setFolder(uri: Uri) {
        val cr = getApplication<Application>().contentResolver
        runCatching {
            cr.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
        store.folderUri = uri.toString()
        openFolder(uri)
    }

    private fun openFolder(uri: Uri) {
        val f = LocalFolder(getApplication(), uri)
        folder = f
        _ui.update { it.copy(folderName = f.displayName) }
        viewModelScope.launch(Dispatchers.IO) { refreshLocalLocked() }
    }

    fun refreshLocal() = viewModelScope.launch(Dispatchers.IO) { refreshLocalLocked() }

    private fun refreshLocalLocked() {
        val f = folder ?: return
        val list = runCatching { f.list().filter { !it.isDirectory } }.getOrDefault(emptyList())
        _ui.update { it.copy(localEntries = list) }
    }

    fun deleteLocal(e: LocalEntry) = viewModelScope.launch(Dispatchers.IO) {
        folder?.delete(e.uri)
        refreshLocalLocked()
    }

    suspend fun readLocalText(e: LocalEntry): String = withContext(Dispatchers.IO) {
        folder?.readText(e.uri) ?: ""
    }

    override fun onCleared() {
        runCatching { getApplication<Application>().unregisterReceiver(usbReceiver) }
        link?.close()
        super.onCleared()
    }

    companion object {
        fun joinRemote(dir: String, name: String): String =
            if (dir.isEmpty()) name else if (dir.endsWith("\\") || dir.endsWith(":")) dir + name else "$dir\\$name"

        fun parentRemote(path: String): String? {
            val p = path.trimEnd('\\')
            val idx = p.lastIndexOf('\\')
            if (idx < 0) return null
            return p.substring(0, idx + 1)
        }

        private val NAMES = mapOf(
            "NUL" to 0x00, "STX" to 0x02, "ETX" to 0x03, "EOT" to 0x04, "ENQ" to 0x05, "ACK" to 0x06,
            "LF" to 0x0A, "CR" to 0x0D, "DLE" to 0x10, "DC1" to 0x11, "XON" to 0x11, "DC2" to 0x12,
            "DC3" to 0x13, "XOFF" to 0x13, "NAK" to 0x15, "ESC" to 0x1B,
        )
        private val CODE_NAMES = NAMES.entries.filter { it.key != "XON" && it.key != "XOFF" }.associate { it.value to it.key }

        fun parseEscapes(s: String): ByteArray {
            val out = ByteArrayOutputStream()
            var i = 0
            while (i < s.length) {
                val c = s[i]
                if (c == '\\' && i + 1 < s.length) {
                    when (s[i + 1]) {
                        'r' -> { out.write(0x0D); i += 2; continue }
                        'n' -> { out.write(0x0A); i += 2; continue }
                        '\\' -> { out.write('\\'.code); i += 2; continue }
                        'x' -> if (i + 4 <= s.length) {
                            val v = s.substring(i + 2, i + 4).toIntOrNull(16)
                            if (v != null) { out.write(v); i += 4; continue }
                        }
                    }
                }
                if (c == '<') {
                    val end = s.indexOf('>', i)
                    if (end > i) {
                        val v = NAMES[s.substring(i + 1, end).uppercase()]
                        if (v != null) { out.write(v); i = end + 1; continue }
                    }
                }
                out.write(if (c.code < 256) c.code else '?'.code)
                i++
            }
            return out.toByteArray()
        }

        fun formatLogLine(l: LogLine, hex: Boolean): String {
            val bytes = l.data.toByteArray()
            val prefix = when (l.dir) { Dir.TX -> "→ "; Dir.RX -> "← "; Dir.INFO -> "• " }
            if (l.dir == Dir.INFO) return prefix + String(bytes)
            val body = if (hex) bytes.joinToString(" ") { "%02X".format(it.toInt() and 0xFF) }
            else buildString {
                for (b in bytes) {
                    val v = b.toInt() and 0xFF
                    when {
                        v == 0x0A -> append("<LF>\n   ")
                        v < 0x20 || v == 0x7F -> append('<').append(CODE_NAMES[v] ?: "%02X".format(v)).append('>')
                        else -> append(v.toChar())
                    }
                }
            }
            return prefix + body
        }
    }
}
