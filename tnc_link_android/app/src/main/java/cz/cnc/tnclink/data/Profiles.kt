package cz.cnc.tnclink.data

import android.content.Context
import cz.cnc.tnclink.net.HwFlow
import cz.cnc.tnclink.net.Parity
import cz.cnc.tnclink.net.SerialParams
import cz.cnc.tnclink.proto.BccMode
import cz.cnc.tnclink.proto.LineEnding
import cz.cnc.tnclink.proto.TextTransferOptions
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Fyzické připojení k řízení. */
enum class LinkType(val label: String, val description: String) {
    WIFI("WiFi (ESP most / Ethernet TNC)", "TCP spojení na IP adresu ESP RS-232 mostu nebo řízení."),
    USB("USB kabel (převodník USB → RS-232)", "Převodník FTDI / PL2303 / CP210x / CH340 zapojený do telefonu přes OTG redukci USB-C."),
}

enum class Protocol(val label: String, val defaultPort: Int, val description: String) {
    TEXT(
        "Text (EXT / ME / FE)",
        23,
        "Blokový přenos NC programu jako text s XON/XOFF a ETX. TNC rozhraní nastavte na EXT1/EXT2 (nebo ME/FE). Nejspolehlivější režim pro RS-232 (ESP i USB kabel).",
    ),
    LSV2_SERIAL(
        "LSV-2 sériově (jako TNCremo)",
        23,
        "Protokol TNCremo po RS-232 – správa souborů na řízení. Rozhraní TNC nastavte na LSV-2, typicky 115200 8N1 bez handshake. Ověřeno na TNC 426/430.",
    ),
    LSV2_TCP(
        "LSV-2 Ethernet (port 19000) – jen WiFi",
        19000,
        "Pro TNC s ethernetovým rozhraním (iTNC 530, TNC 320/620/640, TNC7) – stejné jako TNCremo přes síť.",
    ),
}

data class MachineProfile(
    val id: String = UUID.randomUUID().toString(),
    val name: String = "Stroj",
    val link: LinkType = LinkType.WIFI,
    val host: String = "192.168.4.1",
    val port: Int = 23,
    val protocol: Protocol = Protocol.TEXT,
    val bccMode: BccMode = BccMode.DATA_AND_ETX,
    val startDir: String = "TNC:\\",
    val text: TextTransferOptions = TextTransferOptions(),
    /** Parametry RS-232 pro USB převodník. */
    val serial: SerialParams = SerialParams(),
    /** Preferovaný převodník "VID:PID" (prázdné = první nalezený). */
    val usbKey: String = "",
) {
    val connectionText: String
        get() = if (link == LinkType.USB) "USB · ${serial.short}" else "$host:$port"

    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id); put("name", name); put("host", host); put("port", port)
        put("protocol", protocol.name); put("bcc", bccMode.name); put("startDir", startDir)
        put("waitDc1", text.waitForDc1); put("xonxoff", text.xonXoff); put("etx", text.sendEtx)
        put("eol", text.lineEnding.name); put("lineDelay", text.lineDelayMs)
        put("startTimeout", text.startTimeoutSec); put("rxDc1", text.sendDc1OnReceive)
        put("rxIdle", text.receiveIdleSec)
        put("link", link.name); put("usbKey", usbKey)
        put("baud", serial.baud); put("dataBits", serial.dataBits); put("parity", serial.parity.name)
        put("stopBits", serial.stopBits); put("hwFlow", serial.hwFlow.name)
    }

    companion object {
        fun fromJson(o: JSONObject): MachineProfile {
            val d = TextTransferOptions()
            return MachineProfile(
                id = o.optString("id", UUID.randomUUID().toString()),
                name = o.optString("name", "Stroj"),
                host = o.optString("host", "192.168.4.1"),
                port = o.optInt("port", 23),
                protocol = runCatching { Protocol.valueOf(o.optString("protocol")) }.getOrDefault(Protocol.TEXT),
                bccMode = runCatching { BccMode.valueOf(o.optString("bcc")) }.getOrDefault(BccMode.DATA_AND_ETX),
                startDir = o.optString("startDir", "TNC:\\"),
                text = TextTransferOptions(
                    waitForDc1 = o.optBoolean("waitDc1", d.waitForDc1),
                    xonXoff = o.optBoolean("xonxoff", d.xonXoff),
                    sendEtx = o.optBoolean("etx", d.sendEtx),
                    lineEnding = runCatching { LineEnding.valueOf(o.optString("eol")) }.getOrDefault(d.lineEnding),
                    lineDelayMs = o.optInt("lineDelay", d.lineDelayMs),
                    startTimeoutSec = o.optInt("startTimeout", d.startTimeoutSec),
                    sendDc1OnReceive = o.optBoolean("rxDc1", d.sendDc1OnReceive),
                    receiveIdleSec = o.optInt("rxIdle", d.receiveIdleSec),
                ),
                link = runCatching { LinkType.valueOf(o.optString("link")) }.getOrDefault(LinkType.WIFI),
                usbKey = o.optString("usbKey", ""),
                serial = SerialParams(
                    baud = o.optInt("baud", 9600),
                    dataBits = o.optInt("dataBits", 7),
                    parity = runCatching { Parity.valueOf(o.optString("parity")) }.getOrDefault(Parity.EVEN),
                    stopBits = o.optInt("stopBits", 2),
                    hwFlow = runCatching { HwFlow.valueOf(o.optString("hwFlow")) }.getOrDefault(HwFlow.NONE),
                ),
            )
        }
    }
}

class ProfileStore(context: Context) {
    private val prefs = context.getSharedPreferences("tnclink", Context.MODE_PRIVATE)

    fun load(): List<MachineProfile> {
        val raw = prefs.getString("profiles", null) ?: return listOf(MachineProfile(name = "TNC přes ESP"))
        return runCatching {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { MachineProfile.fromJson(arr.getJSONObject(it)) }
        }.getOrDefault(emptyList()).ifEmpty { listOf(MachineProfile(name = "TNC přes ESP")) }
    }

    fun save(list: List<MachineProfile>) {
        val arr = JSONArray()
        list.forEach { arr.put(it.toJson()) }
        prefs.edit().putString("profiles", arr.toString()).apply()
    }

    var selectedId: String?
        get() = prefs.getString("selected", null)
        set(v) = prefs.edit().putString("selected", v).apply()

    var folderUri: String?
        get() = prefs.getString("folder", null)
        set(v) = prefs.edit().putString("folder", v).apply()
}
