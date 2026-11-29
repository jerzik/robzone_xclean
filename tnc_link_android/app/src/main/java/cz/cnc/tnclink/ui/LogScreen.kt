package cz.cnc.tnclink.ui

import android.content.Intent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.DeleteSweep
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import cz.cnc.tnclink.net.Dir
import kotlinx.coroutines.delay

@Composable
fun LogScreen(vm: MainViewModel, ui: UiState) {
    val ctx = LocalContext.current
    val listState = rememberLazyListState()
    var input by remember { mutableStateOf("") }

    LaunchedEffect(ui.log.size) {
        if (ui.log.isNotEmpty()) listState.scrollToItem(ui.log.size - 1)
    }
    // V nečinnosti číst příchozí data, aby byla vidět v logu (terminál)
    LaunchedEffect(ui.conn, ui.busy) {
        while (ui.conn == ConnState.CONNECTED && !ui.busy) {
            vm.terminalPoll()
            delay(300)
        }
    }

    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            FilterChip(selected = ui.hexLog, onClick = { vm.toggleHex() }, label = { Text("HEX") })
            Spacer(Modifier.weight(1f))
            IconButton(onClick = {
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_SUBJECT, "TNC Link log")
                    putExtra(Intent.EXTRA_TEXT, vm.logAsText())
                }
                ctx.startActivity(Intent.createChooser(send, "Sdílet log"))
            }) { Icon(Icons.Default.Share, "Sdílet") }
            IconButton(onClick = { vm.clearLog() }) { Icon(Icons.Default.DeleteSweep, "Vymazat") }
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 12.dp), state = listState) {
            itemsIndexed(ui.log) { _, l ->
                val color = when (l.dir) {
                    Dir.TX -> Color(0xFF2E7D32)
                    Dir.RX -> Color(0xFF1565C0)
                    Dir.INFO -> MaterialTheme.colorScheme.onSurfaceVariant
                }
                Text(
                    MainViewModel.formatLogLine(l, ui.hexLog),
                    color = color, fontFamily = FontFamily.Monospace, fontSize = 12.sp,
                )
            }
        }
        Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(
                input, { input = it }, Modifier.weight(1f), singleLine = true,
                label = { Text("Poslat (\\r \\n \\x11 <DC1> <ETX> …)") },
            )
            Spacer(Modifier.width(6.dp))
            IconButton(onClick = { vm.terminalSend(input) }, enabled = ui.conn == ConnState.CONNECTED) {
                Icon(Icons.AutoMirrored.Filled.Send, "Poslat")
            }
        }
        Text(
            "→ odesláno   ← přijato   • info",
            Modifier.padding(start = 12.dp, bottom = 4.dp),
            style = MaterialTheme.typography.labelSmall,
        )
    }
}
