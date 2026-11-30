package cz.cnc.tnclink.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.InsertDriveFile
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CreateNewFolder
import androidx.compose.material.icons.filled.SelectAll
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Upload
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cz.cnc.tnclink.data.LocalEntry
import cz.cnc.tnclink.data.Protocol
import cz.cnc.tnclink.proto.RemoteEntry
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun FilesScreen(vm: MainViewModel, ui: UiState) {
    val pickFolder = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) vm.setFolder(uri)
    }
    val connected = ui.conn == ConnState.CONNECTED
    val protocol = ui.profile?.protocol ?: Protocol.TEXT
    val isLsv2 = protocol != Protocol.TEXT
    var preview by remember { mutableStateOf<Pair<String, String>?>(null) }
    var askOverwrite by remember { mutableStateOf<LocalEntry?>(null) }
    var deleteRemote by remember { mutableStateOf<RemoteEntry?>(null) }
    var mkdir by remember { mutableStateOf(false) }
    var rxName by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    // Hromadný výběr: podržením položky se zapne, ťuknutím se pak přidávají/odebírají další
    var selRemote by remember { mutableStateOf(setOf<String>()) }
    var selLocal by remember { mutableStateOf(setOf<String>()) }
    var askOverwriteMany by remember { mutableStateOf<List<LocalEntry>?>(null) }
    LaunchedEffect(ui.remotePath) { selRemote = emptySet() }
    LaunchedEffect(ui.folderName) { selLocal = emptySet() }

    Column(Modifier.fillMaxSize()) {
        // ---------- Telefon ----------
        SectionHeader(
            title = "Telefon: ${ui.folderName ?: "nevybráno"}",
            actions = {
                IconButton(onClick = { pickFolder.launch(null) }) { Icon(Icons.Default.FolderOpen, "Vybrat složku") }
                IconButton(onClick = { vm.refreshLocal() }) { Icon(Icons.Default.Refresh, "Obnovit") }
            },
        )
        Box(Modifier.weight(1f).fillMaxWidth()) {
            if (ui.folderName == null) {
                Column(Modifier.padding(16.dp)) {
                    Text("Vyberte složku s NC programy (např. Download/NC).", style = MaterialTheme.typography.bodyMedium)
                    Spacer(Modifier.width(8.dp))
                    Button(onClick = { pickFolder.launch(null) }) { Text("Vybrat složku") }
                }
            } else {
                LazyColumn(Modifier.fillMaxSize()) {
                    if (selLocal.isNotEmpty()) item {
                        SelectionBar(
                            count = selLocal.size,
                            onAll = { selLocal = ui.localEntries.map { it.uri.toString() }.toSet() },
                            onClear = { selLocal = emptySet() },
                        ) {
                            Button(onClick = {
                                val chosen = ui.localEntries.filter { it.uri.toString() in selLocal }
                                val clash = chosen.any { c -> ui.remoteEntries.any { it.name.equals(c.name, true) } }
                                if (clash) askOverwriteMany = chosen else vm.uploadMany(chosen, overwrite = false)
                                selLocal = emptySet()
                            }, enabled = connected && isLsv2 && !ui.busy) {
                                Icon(Icons.Default.Upload, null); Spacer(Modifier.width(4.dp)); Text("Do TNC")
                            }
                        }
                    }
                    items(ui.localEntries, key = { it.uri.toString() }) { e ->
                        val key = e.uri.toString()
                        LocalRow(
                            e, connected = connected && !ui.busy, isLsv2 = isLsv2,
                            selecting = selLocal.isNotEmpty(), selected = key in selLocal,
                            onToggle = { selLocal = if (key in selLocal) selLocal - key else selLocal + key },
                            onSend = {
                                if (isLsv2) {
                                    if (ui.remoteEntries.any { it.name.equals(e.name, true) }) askOverwrite = e
                                    else vm.upload(e, overwrite = false)
                                } else vm.sendText(e)
                            },
                            onPreview = { scope.launch { preview = e.name to vm.readLocalText(e).take(200_000) } },
                            onDelete = { vm.deleteLocal(e) },
                        )
                    }
                    if (ui.localEntries.isEmpty()) item { Text("Složka je prázdná", Modifier.padding(16.dp)) }
                }
            }
        }
        HorizontalDivider()

        // ---------- TNC ----------
        if (!isLsv2) {
            SectionHeader(title = "TNC – textový přenos (EXT/ME)") {}
            Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "Odeslání: klepněte na soubor nahoře → „Odeslat do TNC“. Aplikace počká na DC1 z řízení – " +
                        "na TNC spusťte načtení programu z externího zařízení.",
                    style = MaterialTheme.typography.bodySmall,
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        rxName, { rxName = it }, singleLine = true, modifier = Modifier.weight(1f),
                        label = { Text("Název souboru (prázdné = podle BEGIN PGM)") },
                    )
                    Spacer(Modifier.width(8.dp))
                    Button(onClick = { vm.receiveText(rxName) }, enabled = connected && !ui.busy) {
                        Icon(Icons.Default.Download, null); Spacer(Modifier.width(4.dp)); Text("Přijmout z TNC")
                    }
                }
            }
        } else {
            SectionHeader(
                title = "TNC: ${ui.remotePath.ifEmpty { if (connected) "…" else "nepřipojeno" }}",
                actions = {
                    IconButton(onClick = { vm.upRemote() }, enabled = connected && !ui.busy) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, "Nahoru")
                    }
                    IconButton(onClick = { mkdir = true }, enabled = connected && !ui.busy) {
                        Icon(Icons.Default.CreateNewFolder, "Nový adresář")
                    }
                    IconButton(onClick = { vm.refreshRemote() }, enabled = connected && !ui.busy) {
                        Icon(Icons.Default.Refresh, "Obnovit")
                    }
                },
            )
            if (ui.drives.isNotEmpty()) {
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    ui.drives.forEach { d ->
                        AssistChip(onClick = { vm.goRemote(if (d.endsWith("\\")) d else "$d\\") }, label = { Text(d) })
                    }
                }
            }
            Box(Modifier.weight(1f).fillMaxWidth()) {
                LazyColumn(Modifier.fillMaxSize()) {
                    if (selRemote.isNotEmpty()) item {
                        SelectionBar(
                            count = selRemote.size,
                            onAll = { selRemote = ui.remoteEntries.map { it.name }.toSet() },
                            onClear = { selRemote = emptySet() },
                        ) {
                            Button(onClick = {
                                vm.downloadMany(ui.remoteEntries.filter { it.name in selRemote })
                                selRemote = emptySet()
                            }, enabled = connected && !ui.busy && ui.folderName != null) {
                                Icon(Icons.Default.Download, null); Spacer(Modifier.width(4.dp)); Text("Do telefonu")
                            }
                        }
                    }
                    items(ui.remoteEntries, key = { it.name }) { e ->
                        RemoteRow(
                            e, enabled = connected && !ui.busy,
                            selecting = selRemote.isNotEmpty(), selected = e.name in selRemote,
                            onToggle = { selRemote = if (e.name in selRemote) selRemote - e.name else selRemote + e.name },
                            onOpen = { onFile -> vm.openRemote(e, onFile) },
                            onDownload = { vm.download(e) },
                            onDelete = { deleteRemote = e },
                        )
                    }
                    if (connected && ui.remoteEntries.isEmpty() && !ui.busy) item { Text("Adresář je prázdný", Modifier.padding(16.dp)) }
                }
            }
            ui.control?.let {
                Text(
                    "${it.controlType}  NC ${it.ncVersion}",
                    Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                    style = MaterialTheme.typography.labelSmall,
                )
            }
        }
    }

    preview?.let { (name, content) ->
        AlertDialog(
            onDismissRequest = { preview = null },
            title = { Text(name) },
            text = {
                Box(Modifier.heightIn(max = 480.dp).verticalScroll(rememberScrollState()).horizontalScroll(rememberScrollState())) {
                    Text(content, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
                }
            },
            confirmButton = { TextButton(onClick = { preview = null }) { Text("Zavřít") } },
        )
    }
    askOverwrite?.let { e ->
        AlertDialog(
            onDismissRequest = { askOverwrite = null },
            title = { Text("${e.name} na řízení již existuje") },
            text = { Text("Přepsat soubor na TNC?") },
            confirmButton = { TextButton(onClick = { vm.upload(e, overwrite = true); askOverwrite = null }) { Text("Přepsat") } },
            dismissButton = { TextButton(onClick = { askOverwrite = null }) { Text("Zrušit") } },
        )
    }
    askOverwriteMany?.let { list ->
        val existing = list.filter { c -> ui.remoteEntries.any { it.name.equals(c.name, true) } }
        AlertDialog(
            onDismissRequest = { askOverwriteMany = null },
            title = { Text("Na řízení už existuje ${existing.size} z ${list.size} souborů") },
            text = { Text(existing.joinToString(", ") { it.name }) },
            confirmButton = { TextButton(onClick = { vm.uploadMany(list, overwrite = true); askOverwriteMany = null }) { Text("Přepsat") } },
            dismissButton = {
                TextButton(onClick = { vm.uploadMany(list, overwrite = false); askOverwriteMany = null }) { Text("Přeskočit existující") }
            },
        )
    }
    deleteRemote?.let { e ->
        AlertDialog(
            onDismissRequest = { deleteRemote = null },
            title = { Text("Smazat ${e.name} na řízení?") },
            confirmButton = { TextButton(onClick = { vm.deleteRemote(e); deleteRemote = null }) { Text("Smazat") } },
            dismissButton = { TextButton(onClick = { deleteRemote = null }) { Text("Zrušit") } },
        )
    }
    if (mkdir) {
        var name by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { mkdir = false },
            title = { Text("Nový adresář na TNC") },
            text = { OutlinedTextField(name, { name = it }, singleLine = true, label = { Text("Název") }) },
            confirmButton = {
                TextButton(onClick = { vm.mkdirRemote(name.trim()); mkdir = false }, enabled = name.isNotBlank()) { Text("Vytvořit") }
            },
            dismissButton = { TextButton(onClick = { mkdir = false }) { Text("Zrušit") } },
        )
    }
}

@Composable
private fun SectionHeader(title: String, actions: @Composable () -> Unit) {
    Surface(tonalElevation = 3.dp) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, Modifier.weight(1f).padding(vertical = 12.dp), style = MaterialTheme.typography.titleSmall,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
            actions()
        }
    }
}

private val dateFmt = SimpleDateFormat("dd.MM.yy HH:mm", Locale.getDefault())

private fun sizeText(n: Long): String = when {
    n < 1024 -> "$n B"
    n < 1024 * 1024 -> "%.1f kB".format(n / 1024.0)
    else -> "%.1f MB".format(n / 1024.0 / 1024.0)
}

@Composable
private fun SelectionBar(count: Int, onAll: () -> Unit, onClear: () -> Unit, action: @Composable () -> Unit) {
    Surface(tonalElevation = 6.dp) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onClear) { Icon(Icons.Default.Close, "Zrušit výběr") }
            Text("Vybráno: $count", Modifier.weight(1f))
            IconButton(onClick = onAll) { Icon(Icons.Default.SelectAll, "Vybrat vše") }
            action()
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun LocalRow(
    e: LocalEntry, connected: Boolean, isLsv2: Boolean,
    selecting: Boolean, selected: Boolean, onToggle: () -> Unit,
    onSend: () -> Unit, onPreview: () -> Unit, onDelete: () -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier.fillMaxWidth()
                .combinedClickable(onClick = { if (selecting) onToggle() else menu = true }, onLongClick = onToggle)
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (selecting) Checkbox(selected, onCheckedChange = null)
            else Icon(Icons.AutoMirrored.Filled.InsertDriveFile, null)
            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                Text(e.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("${sizeText(e.size)}  ${if (e.modified > 0) dateFmt.format(Date(e.modified)) else ""}",
                    style = MaterialTheme.typography.bodySmall)
            }
            IconButton(onClick = onSend, enabled = connected) { Icon(Icons.Default.Upload, "Odeslat do TNC") }
        }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            DropdownMenuItem(text = { Text(if (isLsv2) "Odeslat do TNC (aktuální adresář)" else "Odeslat do TNC") },
                enabled = connected, onClick = { menu = false; onSend() })
            DropdownMenuItem(text = { Text("Náhled") }, onClick = { menu = false; onPreview() })
            DropdownMenuItem(text = { Text("Smazat z telefonu") }, onClick = { menu = false; onDelete() })
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RemoteRow(
    e: RemoteEntry, enabled: Boolean,
    selecting: Boolean, selected: Boolean, onToggle: () -> Unit,
    onOpen: (onFile: () -> Unit) -> Unit, onDownload: () -> Unit, onDelete: () -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier.fillMaxWidth()
                .combinedClickable(
                    enabled = enabled,
                    onClick = {
                        when {
                            selecting -> onToggle()
                            // Složka (nebo položka bez přípony): zkusit C_DC; když to není adresář, ukázat menu souboru
                            e.isDirectory || e.isDrive || !e.name.contains('.') -> onOpen { menu = true }
                            else -> menu = true
                        }
                    },
                    onLongClick = { if (!e.isDrive) onToggle() },
                )
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (selecting) Checkbox(selected, onCheckedChange = null)
            else Icon(if (e.isDirectory || e.isDrive) Icons.Default.Folder else Icons.AutoMirrored.Filled.InsertDriveFile, null)
            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                Text(e.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (!e.isDirectory) Text("${sizeText(e.size)}  ${e.dateText}", style = MaterialTheme.typography.bodySmall)
            }
            if (e.isProtected) Icon(Icons.Default.Lock, "Chráněno")
            if (!e.isDrive && !selecting) {
                IconButton(onClick = onDownload, enabled = enabled) {
                    Icon(Icons.Default.Download, if (e.isDirectory) "Stáhnout celý adresář" else "Stáhnout")
                }
            }
        }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            DropdownMenuItem(text = { Text("Stáhnout do telefonu") }, onClick = { menu = false; onDownload() })
            DropdownMenuItem(text = { Text("Smazat na TNC") }, onClick = { menu = false; onDelete() })
        }
    }
}

@Suppress("unused")
@Composable
private fun EmptyCard(text: String) {
    Card(Modifier.fillMaxWidth().padding(16.dp)) { Text(text, Modifier.padding(16.dp)) }
}
