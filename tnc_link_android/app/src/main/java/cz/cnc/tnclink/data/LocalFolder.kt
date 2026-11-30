package cz.cnc.tnclink.data

import android.content.Context
import android.net.Uri
import androidx.documentfile.provider.DocumentFile
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream

data class LocalEntry(val name: String, val size: Long, val modified: Long, val isDirectory: Boolean, val uri: Uri)

/**
 * Pracovní složka v telefonu (vybraná přes systémový výběr složky – SAF),
 * např. Download/NC nebo složka synchronizovaná z PC.
 */
class LocalFolder(private val context: Context, val rootUri: Uri) {
    private val root: DocumentFile = DocumentFile.fromTreeUri(context, rootUri)
        ?: throw IOException("Složku nelze otevřít")

    val displayName: String get() = root.name ?: rootUri.lastPathSegment ?: "složka"

    fun list(dir: DocumentFile = root): List<LocalEntry> =
        dir.listFiles()
            .map { LocalEntry(it.name ?: "?", it.length(), it.lastModified(), it.isDirectory, it.uri) }
            .sortedWith(compareBy<LocalEntry>({ !it.isDirectory }, { it.name.lowercase() }))

    fun dirOf(uri: Uri): DocumentFile? = DocumentFile.fromTreeUri(context, uri)

    fun open(uri: Uri): InputStream =
        context.contentResolver.openInputStream(uri) ?: throw IOException("Soubor nelze otevřít")

    val rootDir: DocumentFile get() = root

    /** Podsložka [name] v [parent] – existující, jinak se vytvoří. */
    fun subdir(parent: DocumentFile, name: String): DocumentFile =
        parent.findFile(name)?.takeIf { it.isDirectory }
            ?: parent.createDirectory(name)
            ?: throw IOException("Nelze vytvořit složku $name")

    /** Vytvoří (nebo přepíše) soubor [name] ve složce [dir] (výchozí kořen). */
    fun create(name: String, dir: DocumentFile = root): OutputStream {
        dir.findFile(name)?.delete()
        val f = dir.createFile("application/octet-stream", name) ?: throw IOException("Nelze vytvořit $name")
        // Některé poskytovatele přidávají příponu – přejmenujeme zpět
        if (f.name != name) f.renameTo(name)
        return context.contentResolver.openOutputStream(f.uri, "wt") ?: throw IOException("Nelze zapisovat $name")
    }

    fun exists(name: String): Boolean = root.findFile(name) != null

    fun delete(uri: Uri): Boolean = DocumentFile.fromSingleUri(context, uri)?.delete() == true

    fun readText(uri: Uri): String = open(uri).use { String(it.readBytes(), Charsets.ISO_8859_1) }

    fun writeText(name: String, text: String) {
        create(name).use { it.write(text.toByteArray(Charsets.ISO_8859_1)) }
    }
}
