package cz.cnc.tnclink.ui

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.LinkOff
import androidx.compose.material.icons.filled.PrecisionManufacturing
import androidx.compose.material.icons.filled.Terminal
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import cz.cnc.tnclink.data.Protocol

class MainActivity : ComponentActivity() {
    private val vm: MainViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val dark = isSystemInDarkTheme()
            MaterialTheme(
                colorScheme = if (dark) darkColorScheme(primary = Color(0xFF7FB2FF))
                else lightColorScheme(primary = Color(0xFF0B57D0)),
            ) {
                Surface(Modifier.fillMaxSize()) { App(vm) }
            }
            val ui by vm.ui.collectAsState()
            // Během spojení nezhasínat displej (přenos by se mohl přerušit)
            LaunchedEffect(ui.conn) {
                if (ui.conn == ConnState.CONNECTED) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun App(vm: MainViewModel) {
    val ui by vm.ui.collectAsState()
    var tab by rememberSaveable { mutableIntStateOf(0) }
    val profile = ui.profile

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text("TNC Link ${cz.cnc.tnclink.BuildConfig.VERSION_NAME}", style = MaterialTheme.typography.titleMedium)
                        Text(
                            profile?.let { "${it.name} · ${ui.linkDescription.ifEmpty { it.connectionText }}" } ?: "",
                            style = MaterialTheme.typography.bodySmall,
                            maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                },
                actions = {
                    when (ui.conn) {
                        ConnState.DISCONNECTED -> Button(onClick = { vm.connect() }, enabled = profile != null) {
                            Icon(Icons.Default.Link, null); Spacer(Modifier.width(6.dp)); Text("Připojit")
                        }
                        ConnState.CONNECTING -> OutlinedButton(onClick = { vm.disconnect() }) { Text("Připojuji…") }
                        ConnState.CONNECTED -> OutlinedButton(onClick = { vm.disconnect() }) {
                            Icon(Icons.Default.LinkOff, null); Spacer(Modifier.width(6.dp)); Text("Odpojit")
                        }
                    }
                    Spacer(Modifier.width(8.dp))
                },
            )
        },
        bottomBar = {
            NavigationBar {
                NavigationBarItem(selected = tab == 0, onClick = { tab = 0 },
                    icon = { Icon(Icons.Default.PrecisionManufacturing, null) }, label = { Text("Stroje") })
                NavigationBarItem(selected = tab == 1, onClick = { tab = 1 },
                    icon = { Icon(Icons.Default.Folder, null) }, label = { Text("Soubory") })
                NavigationBarItem(selected = tab == 2, onClick = { tab = 2 },
                    icon = { Icon(Icons.Default.Terminal, null) }, label = { Text("Log") })
            }
        },
    ) { pad ->
        Column(Modifier.padding(pad).fillMaxSize()) {
            StatusBar(ui, onCancel = { vm.cancel() }, showCancel = profile?.protocol == Protocol.TEXT)
            when (tab) {
                0 -> MachinesScreen(vm, ui)
                1 -> FilesScreen(vm, ui)
                else -> LogScreen(vm, ui)
            }
        }
    }
}

@Composable
private fun StatusBar(ui: UiState, onCancel: () -> Unit, showCancel: Boolean) {
    if (ui.status.isEmpty() && !ui.busy) return
    Surface(tonalElevation = 2.dp) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(ui.status, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, maxLines = 2,
                    overflow = TextOverflow.Ellipsis)
                if (ui.busy && showCancel) TextButton(onClick = onCancel) { Text("Zrušit") }
            }
            if (ui.busy) {
                val p = ui.progress
                if (p != null) LinearProgressIndicator(progress = { p }, modifier = Modifier.fillMaxWidth())
                else LinearProgressIndicator(Modifier.fillMaxWidth())
            }
        }
    }
}
