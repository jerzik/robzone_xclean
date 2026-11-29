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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExtendedFloatingActionButton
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
import cz.cnc.tnclink.data.MachineProfile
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
                            Text("${p.host}:${p.port}", style = MaterialTheme.typography.bodyMedium)
                            Text(p.protocol.label, style = MaterialTheme.typography.bodySmall)
                        }
                        IconButton(onClick = { editing = p }) { Icon(Icons.Default.Edit, "Upravit") }
                        IconButton(onClick = { deleting = p }) { Icon(Icons.Default.Delete, "Smazat") }
                    }
                }
            }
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
        ProfileEditor(p, onDismiss = { editing = null }, onSave = { vm.saveProfile(it); editing = null })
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
private fun SetupHelp() {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Nastavení TNC + ESP", style = MaterialTheme.typography.titleSmall)
            Text(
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
private fun ProfileEditor(initial: MachineProfile, onDismiss: () -> Unit, onSave: (MachineProfile) -> Unit) {
    var name by remember { mutableStateOf(initial.name) }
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
                OutlinedTextField(host, { host = it.trim() }, label = { Text("IP adresa ESP / řízení") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), modifier = Modifier.fillMaxWidth())
                OutlinedTextField(port, { port = it.filter(Char::isDigit) }, label = { Text("TCP port") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())

                Text("Protokol", style = MaterialTheme.typography.titleSmall)
                Protocol.entries.forEach { pr ->
                    Row(Modifier.fillMaxWidth().clickable {
                        if (port == protocol.defaultPort.toString()) port = pr.defaultPort.toString()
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
            }, enabled = host.isNotBlank()) { Text("Uložit") }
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
