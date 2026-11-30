package cz.cnc.tnclink.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Usb
import androidx.compose.material.icons.filled.Wifi
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import cz.cnc.tnclink.data.LinkType
import cz.cnc.tnclink.data.MachineProfile
import cz.cnc.tnclink.net.HwFlow
import cz.cnc.tnclink.net.Parity
import cz.cnc.tnclink.net.SerialParams
import cz.cnc.tnclink.net.UsbSerialInfo
import cz.cnc.tnclink.data.Protocol
import cz.cnc.tnclink.proto.BccMode
import cz.cnc.tnclink.proto.LineEnding

@Composable
fun MachinesScreen(vm: MainViewModel, ui: UiState) {
    var editing by remember { mutableStateOf<MachineProfile?>(null) }
    var deleting by remember { mutableStateOf<MachineProfile?>(null) }

    Column(Modifier.fillMaxSize()) {
        LazyColumn(
            Modifier.weight(1f).fillMaxWidth(),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            items(ui.profiles, key = { it.id }) { p ->
                val selected = p.id == ui.profile?.id
                Card(
                    Modifier.fillMaxWidth().clickable { vm.selectProfile(p.id) },
                    colors = if (selected) CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer)
                    else CardDefaults.cardColors(),
                ) {
                    Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(selected = selected, onClick = { vm.selectProfile(p.id) })
                        Column(Modifier.weight(1f)) {
                            Text(p.name, style = MaterialTheme.typography.titleMedium)
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(if (p.link == LinkType.USB) Icons.Default.Usb else Icons.Default.Wifi, null,
                                    Modifier.padding(end = 4.dp))
                                Text(p.connectionText, style = MaterialTheme.typography.bodyMedium)
                            }
                            Text(p.protocol.label, style = MaterialTheme.typography.bodySmall)
                        }
                        IconButton(onClick = { editing = p }) { Icon(Icons.Default.Edit, "Upravit") }
                        IconButton(onClick = { deleting = p }) { Icon(Icons.Default.Delete, "Smazat") }
                    }
                }
            }
            item { UsbStatus(ui.usbDevices, onRefresh = { vm.refreshUsb() }) }
            item { SetupHelp() }
        }
        Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.End) {
            ExtendedFloatingActionButton(
                onClick = { editing = MachineProfile(name = "Stroj ${ui.profiles.size + 1}") },
                icon = { Icon(Icons.Default.Add, null) },
                text = { Text("Nový stroj") },
            )
        }
    }

    editing?.let { p ->
        ProfileEditor(
            p, ui.usbDevices, onRefreshUsb = { vm.refreshUsb() },
            onDismiss = { editing = null }, onSave = { vm.saveProfile(it); editing = null },
        )
    }
    deleting?.let { p ->
        AlertDialog(
            onDismissRequest = { deleting = null },
            title = { Text("Smazat ${p.name}?") },
            confirmButton = { TextButton(onClick = { vm.deleteProfile(p.id); deleting = null }) { Text("Smazat") } },
            dismissButton = { TextButton(onClick = { deleting = null }) { Text("Zpět") } },
        )
    }
}

@Composable
private fun UsbStatus(devices: List<UsbSerialInfo>, onRefresh: () -> Unit) {
    Card(Modifier.fillMaxWidth()) {
        Row(Modifier.padding(start = 14.dp, end = 4.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Default.Usb, null)
            Column(Modifier.weight(1f).padding(start = 10.dp)) {
                Text("USB převodníky", style = MaterialTheme.typography.titleSmall)
                if (devices.isEmpty()) Text("Nic nepřipojeno", style = MaterialTheme.typography.bodySmall)
                devices.forEach { Text(it.label, style = MaterialTheme.typography.bodySmall) }
            }
            IconButton(onClick = onRefresh) { Icon(Icons.Default.Refresh, "Hledat") }
        }
    }
}

@Composable
private fun SetupHelp() {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Nastavení TNC + ESP", style = MaterialTheme.typography.titleSmall)
            Text(
                "• USB kabel: převodník USB → RS-232 (FTDI, PL2303, CP210x, CH340) zapojte přes OTG redukci USB-C. " +
                    "V profilu zvolte „USB kabel“ a nastavte baud / data / paritu / stop bity stejně jako na TNC. " +
                    "Při prvním připojení Android požádá o povolení přístupu k zařízení.\n" +
                    "• ESP most musí být v transparentním režimu (TCP ↔ UART), např. ESP-Link, ser2net nebo firmware " +
                    "z adresáře esp_bridge. Rychlost a formát UART na ESP = nastavení rozhraní TNC (typicky 9600–115200 Bd, 7E2 / 8N1).\n" +
                    "• Režim Text: na TNC (MOD → Nastavení datového rozhraní) zvolte RS232 = EXT1 (FE1/ME). " +
                    "Odeslat: ve správě souborů TNC spusťte příjem (Načíst/Ext) a v aplikaci „Odeslat do TNC“. " +
                    "Přijmout: v aplikaci „Přijmout z TNC“ a na TNC výstup programu.\n" +
                    "• LSV-2 sériově: rozhraní TNC = LSV-2, aplikace pak umí prohlížet adresáře jako TNCremo.\n" +
                    "• LSV-2 Ethernet: zadejte IP řízení, port 19000.",
                style = MaterialTheme.typography.bodySmall,
            )
        }
    }
}

@Composable
private fun ProfileEditor(
    initial: MachineProfile,
    usbDevices: List<UsbSerialInfo>,
    onRefreshUsb: () -> Unit,
    onDismiss: () -> Unit,
    onSave: (MachineProfile) -> Unit,
) {
    var name by remember { mutableStateOf(initial.name) }
    var link by remember { mutableStateOf(initial.link) }
    var usbKey by remember { mutableStateOf(initial.usbKey) }
    var serial by remember { mutableStateOf(initial.serial) }
    var baudText by remember { mutableStateOf(initial.serial.baud.toString()) }
    var host by remember { mutableStateOf(initial.host) }
    var port by remember { mutableStateOf(initial.port.toString()) }
    var protocol by remember { mutableStateOf(initial.protocol) }
    var bcc by remember { mutableStateOf(initial.bccMode) }
    var startDir by remember { mutableStateOf(initial.startDir) }
    var t by remember { mutableStateOf(initial.text) }
    var lineDelay by remember { mutableStateOf(initial.text.lineDelayMs.toString()) }
    var startTimeout by remember { mutableStateOf(initial.text.startTimeoutSec.toString()) }
    var idle by remember { mutableStateOf(initial.text.receiveIdleSec.toString()) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Stroj") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(name, { name = it }, label = { Text("Název") }, singleLine = true, modifier = Modifier.fillMaxWidth())

                Text("Připojení", style = MaterialTheme.typography.titleSmall)
                LinkType.entries.forEach { lt ->
                    Row(Modifier.fillMaxWidth().clickable {
                        link = lt
                        if (lt == LinkType.USB && protocol == Protocol.LSV2_TCP) protocol = Protocol.TEXT
                    }, verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(selected = link == lt, onClick = null)
                        Column(Modifier.padding(start = 6.dp)) {
                            Text(lt.label, style = MaterialTheme.typography.bodyMedium)
                            Text(lt.description, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }

                if (link == LinkType.WIFI) {
                    OutlinedTextField(host, { host = it.trim() }, label = { Text("IP adresa ESP / řízení") }, singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(port, { port = it.filter(Char::isDigit) }, label = { Text("TCP port") }, singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())
                } else {
                    SerialEditor(serial, baudText, { baudText = it }, { serial = it })
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Převodník", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                        IconButton(onClick = onRefreshUsb) { Icon(Icons.Default.Refresh, "Hledat") }
                    }
                    Row(Modifier.fillMaxWidth().clickable { usbKey = "" }, verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(selected = usbKey.isEmpty(), onClick = null)
                        Text("Automaticky (první nalezený)", Modifier.padding(start = 6.dp))
                    }
                    usbDevices.forEach { d ->
                        Row(Modifier.fillMaxWidth().clickable { usbKey = d.key }, verticalAlignment = Alignment.CenterVertically) {
                            RadioButton(selected = usbKey == d.key, onClick = null)
                            Text(d.label, Modifier.padding(start = 6.dp), style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    if (usbKey.isNotEmpty() && usbDevices.none { it.key == usbKey }) {
                        Text("Uložený převodník $usbKey teď není připojen", style = MaterialTheme.typography.bodySmall)
                    }
                }
                HorizontalDivider()

                Text("Protokol", style = MaterialTheme.typography.titleSmall)
                Protocol.entries.filter { link == LinkType.WIFI || it != Protocol.LSV2_TCP }.forEach { pr ->
                    Row(Modifier.fillMaxWidth().clickable {
                        if (port == protocol.defaultPort.toString()) port = pr.defaultPort.toString()
                        // Přepnutí protokolu přednastaví linku, pokud ji uživatel neměnil
                        val untouched = serial.copy(baud = baudText.toIntOrNull() ?: serial.baud)
                        if (pr == Protocol.LSV2_SERIAL && untouched == SerialParams.TEXT_DEFAULT) {
                            serial = SerialParams.LSV2_DEFAULT; baudText = SerialParams.LSV2_DEFAULT.baud.toString()
                            bcc = BccMode.DATA_AND_ETX
                        } else if (pr == Protocol.TEXT && untouched == SerialParams.LSV2_DEFAULT) {
                            serial = SerialParams.TEXT_DEFAULT; baudText = SerialParams.TEXT_DEFAULT.baud.toString()
                        }
                        protocol = pr
                    }, verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(selected = protocol == pr, onClick = null)
                        Column(Modifier.padding(start = 6.dp)) {
                            Text(pr.label, style = MaterialTheme.typography.bodyMedium)
                            Text(pr.description, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
                HorizontalDivider()

                if (protocol != Protocol.TEXT) {
                    OutlinedTextField(startDir, { startDir = it }, label = { Text("Výchozí adresář (např. TNC:\\nc_prog\\)") },
                        singleLine = true, modifier = Modifier.fillMaxWidth())
                }
                if (protocol == Protocol.LSV2_SERIAL) {
                    Text("Kontrolní znak BCC", style = MaterialTheme.typography.titleSmall)
                    BccMode.entries.forEach { m ->
                        Row(Modifier.fillMaxWidth().clickable { bcc = m }, verticalAlignment = Alignment.CenterVertically) {
                            RadioButton(selected = bcc == m, onClick = null)
                            Text(m.label, Modifier.padding(start = 6.dp))
                        }
                    }
                }
                if (protocol == Protocol.TEXT) {
                    SwitchRow("Před odesláním čekat na DC1 (XON) z TNC", t.waitForDc1) { t = t.copy(waitForDc1 = it) }
                    SwitchRow("Softwarový handshake XON/XOFF (DC1/DC3)", t.xonXoff) { t = t.copy(xonXoff = it) }
                    SwitchRow("Na konci poslat ETX", t.sendEtx) { t = t.copy(sendEtx = it) }
                    SwitchRow("Při příjmu poslat DC1 (výzva)", t.sendDc1OnReceive) { t = t.copy(sendDc1OnReceive = it) }
                    Text("Konce řádků", style = MaterialTheme.typography.titleSmall)
                    Row {
                        LineEnding.entries.forEach { e ->
                            Row(Modifier.clickable { t = t.copy(lineEnding = e) }.padding(end = 8.dp),
                                verticalAlignment = Alignment.CenterVertically) {
                                RadioButton(selected = t.lineEnding == e, onClick = null)
                                Text(e.label, Modifier.padding(start = 4.dp))
                            }
                        }
                    }
                    OutlinedTextField(lineDelay, { lineDelay = it.filter(Char::isDigit) }, label = { Text("Prodleva mezi řádky [ms]") },
                        singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(startTimeout, { startTimeout = it.filter(Char::isDigit) }, label = { Text("Čekání na start [s]") },
                        singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(idle, { idle = it.filter(Char::isDigit) }, label = { Text("Konec příjmu po nečinnosti [s] (0 = jen ETX)") },
                        singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                onSave(
                    initial.copy(
                        name = name.ifBlank { "Stroj" },
                        link = link,
                        usbKey = usbKey,
                        serial = serial.copy(baud = baudText.toIntOrNull()?.coerceIn(50, 4_000_000) ?: 9600),
                        host = host,
                        port = port.toIntOrNull()?.coerceIn(1, 65535) ?: protocol.defaultPort,
                        protocol = protocol,
                        bccMode = bcc,
                        startDir = startDir,
                        text = t.copy(
                            lineDelayMs = lineDelay.toIntOrNull() ?: 0,
                            startTimeoutSec = startTimeout.toIntOrNull()?.coerceAtLeast(1) ?: 120,
                            receiveIdleSec = idle.toIntOrNull() ?: 10,
                        ),
                    ),
                )
            }, enabled = link == LinkType.USB || host.isNotBlank()) { Text("Uložit") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Zrušit") } },
    )
}

@Composable
private fun SwitchRow(label: String, value: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().clickable { onChange(!value) }, verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        Switch(checked = value, onCheckedChange = onChange)
    }
}

@Composable
private fun SerialEditor(
    serial: SerialParams,
    baudText: String,
    onBaudText: (String) -> Unit,
    onChange: (SerialParams) -> Unit,
) {
    Text("Parametry RS-232 (stejné jako na TNC)", style = MaterialTheme.typography.titleSmall)
    OutlinedTextField(
        baudText, { onBaudText(it.filter(Char::isDigit)) }, label = { Text("Přenosová rychlost [Bd]") }, singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth(),
    )
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        SerialParams.BAUDS.filter { it >= 1200 }.forEach { b ->
            FilterChip(selected = baudText == b.toString(), onClick = { onBaudText(b.toString()) }, label = { Text("$b") })
        }
    }
    ChoiceRow("Datové bity", listOf(7, 8), serial.dataBits, { "$it" }) { onChange(serial.copy(dataBits = it)) }
    ChoiceRow("Parita", Parity.entries, serial.parity, { it.label }) { onChange(serial.copy(parity = it)) }
    ChoiceRow("Stop bity", listOf(1, 2), serial.stopBits, { "$it" }) { onChange(serial.copy(stopBits = it)) }
    Text("Handshake převodníku", style = MaterialTheme.typography.bodyMedium)
    HwFlow.entries.forEach { f ->
        Row(Modifier.fillMaxWidth().clickable { onChange(serial.copy(hwFlow = f)) }, verticalAlignment = Alignment.CenterVertically) {
            RadioButton(selected = serial.hwFlow == f, onClick = null)
            Text(f.label, Modifier.padding(start = 6.dp))
        }
    }
    Text(
        "Typicky: EXT/ME 9600 7E2, LSV-2 115200 8N1. Při 3drátovém kabelu (TX, RX, GND) nechte handshake „žádný“ " +
            "a v textovém režimu zapněte XON/XOFF.",
        style = MaterialTheme.typography.bodySmall,
    )
}

@Composable
private fun <T> ChoiceRow(label: String, options: List<T>, selected: T, text: (T) -> String, onSelect: (T) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        options.forEach { o ->
            FilterChip(
                selected = o == selected, onClick = { onSelect(o) }, label = { Text(text(o)) },
                modifier = Modifier.padding(start = 6.dp),
            )
        }
    }
}
