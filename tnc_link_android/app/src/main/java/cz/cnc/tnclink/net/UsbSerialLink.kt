package cz.cnc.tnclink.net

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.hoho.android.usbserial.driver.CdcAcmSerialDriver
import com.hoho.android.usbserial.driver.UsbSerialDriver
import com.hoho.android.usbserial.driver.UsbSerialPort
import com.hoho.android.usbserial.driver.UsbSerialProber
import kotlinx.coroutines.suspendCancellableCoroutine
import java.io.IOException
import kotlin.coroutines.resume

enum class Parity(val label: String, val code: Int, val letter: Char) {
    NONE("žádná", UsbSerialPort.PARITY_NONE, 'N'),
    EVEN("sudá", UsbSerialPort.PARITY_EVEN, 'E'),
    ODD("lichá", UsbSerialPort.PARITY_ODD, 'O'),
}

enum class HwFlow(val label: String) {
    NONE("žádný"),
    RTS_CTS("RTS/CTS (hardwarový)"),
    DTR_DSR("DTR/DSR"),
}

/** Parametry sériové linky – musí odpovídat nastavení rozhraní na TNC. */
data class SerialParams(
    val baud: Int = 9600,
    val dataBits: Int = 7,
    val parity: Parity = Parity.EVEN,
    val stopBits: Int = 2,
    val hwFlow: HwFlow = HwFlow.NONE,
) {
    val short: String get() = "$baud ${dataBits}${parity.letter}$stopBits"

    companion object {
        val BAUDS = listOf(110, 150, 300, 600, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200)

        /** Výchozí linka pro textový přenos EXT/ME. */
        val TEXT_DEFAULT = SerialParams()

        /** Výchozí linka pro LSV-2 (ověřeno s TNCremo na TNC 426/430). */
        val LSV2_DEFAULT = SerialParams(baud = 115200, dataBits = 8, parity = Parity.NONE, stopBits = 1, hwFlow = HwFlow.NONE)
    }
}

/** Nalezený USB převodník. */
data class UsbSerialInfo(val driver: UsbSerialDriver) {
    val device: UsbDevice get() = driver.device
    val key: String get() = "%04X:%04X".format(device.vendorId, device.productId)
    val chip: String
        get() = driver.javaClass.simpleName.removeSuffix("SerialDriver").let {
            when (it) {
                "Ftdi" -> "FTDI"; "Prolific" -> "PL2303"; "Cp21xx" -> "CP210x"; "Ch34x" -> "CH340/341"
                "CdcAcm" -> "CDC-ACM"; else -> it
            }
        }
    val label: String
        get() {
            val name = runCatching { listOfNotNull(device.manufacturerName, device.productName).joinToString(" ") }
                .getOrDefault("").ifBlank { device.deviceName }
            return "$name ($chip, $key)"
        }
}

object UsbSerialFinder {
    const val ACTION_PERMISSION = "cz.cnc.tnclink.USB_PERMISSION"

    /** Všechny připojené převodníky (známé čipy + obecné CDC-ACM zařízení). */
    fun list(context: Context): List<UsbSerialInfo> {
        val mgr = context.getSystemService(UsbManager::class.java) ?: return emptyList()
        val prober = UsbSerialProber.getDefaultProber()
        return mgr.deviceList.values.mapNotNull { dev ->
            val drv = prober.probeDevice(dev) ?: if (hasCdcInterface(dev)) CdcAcmSerialDriver(dev) else null
            drv?.let { UsbSerialInfo(it) }
        }
    }

    private fun hasCdcInterface(dev: UsbDevice): Boolean =
        (0 until dev.interfaceCount).any {
            val c = dev.getInterface(it).interfaceClass
            c == UsbConstants.USB_CLASS_COMM || c == UsbConstants.USB_CLASS_CDC_DATA
        }

    /** Vyžádá si od uživatele oprávnění k USB zařízení (systémový dialog). */
    suspend fun requestPermission(context: Context, device: UsbDevice): Boolean {
        val mgr = context.getSystemService(UsbManager::class.java) ?: return false
        if (mgr.hasPermission(device)) return true
        return suspendCancellableCoroutine { cont ->
            val receiver = object : BroadcastReceiver() {
                override fun onReceive(c: Context, intent: Intent) {
                    if (intent.action != ACTION_PERMISSION) return
                    runCatching { context.unregisterReceiver(this) }
                    if (cont.isActive) cont.resume(mgr.hasPermission(device))
                }
            }
            ContextCompat.registerReceiver(context, receiver, IntentFilter(ACTION_PERMISSION), ContextCompat.RECEIVER_NOT_EXPORTED)
            cont.invokeOnCancellation { runCatching { context.unregisterReceiver(receiver) } }
            val flags = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
            val pi = PendingIntent.getBroadcast(
                context, 0, Intent(ACTION_PERMISSION).setPackage(context.packageName), flags,
            )
            mgr.requestPermission(device, pi)
        }
    }
}

/**
 * Spojení přes USB převodník na RS-232 (OTG kabel / redukce USB-C).
 * Podporuje FTDI, Prolific PL2303, Silabs CP210x, CH340/341 a CDC-ACM.
 */
class UsbSerialLink(
    private val context: Context,
    private val info: UsbSerialInfo,
    private val params: SerialParams,
    override var listener: TrafficListener? = null,
) : ByteLink {
    private var port: UsbSerialPort? = null
    private var reader: Thread? = null
    private val queue = ByteQueue()
    @Volatile private var running = false

    val deviceName: String get() = info.device.deviceName
    override val description: String get() = "USB ${info.chip} ${params.short}"
    override val isConnected: Boolean get() = running && port?.isOpen == true

    override fun connect() {
        close()
        val mgr = context.getSystemService(UsbManager::class.java) ?: throw IOException("USB host není k dispozici")
        if (!mgr.hasPermission(info.device)) throw IOException("Chybí oprávnění k USB zařízení")
        val conn = mgr.openDevice(info.device) ?: throw IOException("USB zařízení nelze otevřít")
        val p = info.driver.ports.firstOrNull() ?: throw IOException("Převodník nemá sériový port")
        try {
            p.open(conn)
            val stop = if (params.stopBits == 2) UsbSerialPort.STOPBITS_2 else UsbSerialPort.STOPBITS_1
            p.setParameters(params.baud, params.dataBits, stop, params.parity.code)
            applyFlow(p)
            runCatching { p.setDTR(true) }
            runCatching { p.setRTS(true) }
        } catch (e: Exception) {
            runCatching { p.close() }
            throw IOException("Nastavení portu selhalo: ${e.message}", e)
        }
        port = p
        queue.clear()
        running = true
        reader = Thread({ readLoop(p) }, "usb-serial-reader").apply { isDaemon = true; start() }
        listener?.onTraffic(Dir.INFO, "Připojeno: ${info.label}, ${params.short}".toByteArray())
    }

    private fun applyFlow(p: UsbSerialPort) {
        val wanted = when (params.hwFlow) {
            HwFlow.NONE -> UsbSerialPort.FlowControl.NONE
            HwFlow.RTS_CTS -> UsbSerialPort.FlowControl.RTS_CTS
            HwFlow.DTR_DSR -> UsbSerialPort.FlowControl.DTR_DSR
        }
        val supported = runCatching { p.supportedFlowControl }.getOrNull()
        if (supported != null && wanted in supported) {
            p.flowControl = wanted
        } else if (wanted != UsbSerialPort.FlowControl.NONE) {
            listener?.onTraffic(
                Dir.INFO,
                "Čip ${info.chip} nepodporuje ${params.hwFlow.label} – použijte XON/XOFF".toByteArray(),
            )
        }
    }

    private fun readLoop(p: UsbSerialPort) {
        val buf = ByteArray(maxOf(64, p.readEndpoint?.maxPacketSize ?: 64) * 4)
        try {
            while (running) {
                val n = p.read(buf, 200)
                if (n > 0) queue.put(buf, n)
            }
        } catch (e: IOException) {
            if (running) {
                running = false
                queue.fail(IOException("USB odpojeno: ${e.message}", e))
            }
        }
    }

    override fun close() {
        val p = port ?: return
        running = false
        runCatching { p.close() }
        reader?.join(500)
        reader = null
        port = null
        queue.fail(IOException("Odpojeno"))
        listener?.onTraffic(Dir.INFO, "Odpojeno".toByteArray())
    }

    override fun write(data: ByteArray, off: Int, len: Int) {
        val p = port ?: throw IOException("Není připojeno")
        if (!running) throw IOException("USB odpojeno")
        val chunk = if (off == 0 && len == data.size) data else data.copyOfRange(off, off + len)
        // timeout podle délky a rychlosti linky (+ rezerva na XOFF/RTS u převodníku)
        val ms = (len * 11_000L / params.baud.coerceAtLeast(1) + 2000).coerceAtMost(60_000).toInt()
        p.write(chunk, ms)
        listener?.onTraffic(Dir.TX, chunk)
    }

    override fun readByte(timeoutMs: Int): Int {
        val b = queue.take(1, timeoutMs)
        if (b.isEmpty()) return -1
        listener?.onTraffic(Dir.RX, b)
        return b[0].toInt() and 0xFF
    }

    override fun readSome(timeoutMs: Int, max: Int): ByteArray {
        val b = queue.take(max, timeoutMs)
        if (b.isNotEmpty()) listener?.onTraffic(Dir.RX, b)
        return b
    }
}
