package link.portalapp.share

import android.content.Intent
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Bundle
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.lifecycleScope
import com.sun.jna.Library
import com.sun.jna.Native
import com.sun.jna.Pointer
import java.io.File
import java.util.UUID
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject

interface Portal : Library {
    fun portal_call(input: String): Pointer
    fun portal_free(output: Pointer)
}

private fun JSONObject.rows(key: String): List<JSONObject> {
    val array = optJSONArray(key) ?: return emptyList()
    return List(array.length()) { array.getJSONObject(it) }
}

class Main : ComponentActivity() {
    private val core by lazy { Native.load("portal", Portal::class.java) }
    private var snapshot by mutableStateOf(JSONObject())
    private var note by mutableStateOf("")
    private val files = mutableStateListOf<File>()
    private val imports = mutableStateListOf<Job>()
    private val activeFiles = mutableListOf<File>()
    private val stageRoot by lazy { File(cacheDir, "shares") }
    private val multicast by lazy {
        applicationContext.getSystemService(WifiManager::class.java).createMulticastLock("Portal")
    }
    private val picker = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) {
        stage(it, null)
    }

    private fun call(op: String, vararg fields: Pair<String, Any>): Boolean {
        val request = JSONObject().put("op", op).put("id", snapshot.optString("id"))
        fields.forEach { request.put(it.first, it.second) }
        val ptr = core.portal_call(request.toString())
        val result = try { JSONObject(ptr.getString(0, "UTF-8")) } finally { core.portal_free(ptr) }
        if (result.has("error")) {
            note = result.getString("error")
            return false
        }
        if (!result.isNull("notice")) note = result.getString("notice")
        if (result.optString("phase") == "idle" && activeFiles.isNotEmpty()) {
            val expired = activeFiles.toList()
            activeFiles.clear()
            lifecycleScope.launch(Dispatchers.IO) { expired.forEach { it.delete() } }
        }
        snapshot = result
        return true
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        call("start", "root" to filesDir.absolutePath)
        state?.getStringArrayList("queue")?.map(::File)?.filter { it.isFile }?.let(files::addAll)
        lifecycleScope.launch(Dispatchers.IO) {
            stageRoot.listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 86400000L }
                ?.forEach { it.deleteRecursively() }
        }
        accept(intent)
        setContent {
            MaterialTheme {
                LaunchedEffect(Unit) {
                    while (isActive) {
                        call("view")
                        delay(500)
                    }
                }
                Screen()
            }
        }
    }

    override fun onSaveInstanceState(out: Bundle) {
        out.putStringArrayList("queue", ArrayList(files.map { it.path }))
        super.onSaveInstanceState(out)
    }

    override fun onStart() {
        super.onStart()
        runCatching { multicast.acquire() }.onFailure { note = "请允许局域网访问" }
    }
    override fun onStop() {
        if (multicast.isHeld) multicast.release()
        super.onStop()
    }
    override fun onDestroy() {
        if (isFinishing) call("end")
        super.onDestroy()
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        accept(intent)
    }

    @Suppress("DEPRECATION")
    private fun accept(input: Intent) {
        if (input.action !in listOf(Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE)) return
        try {
            val uris = linkedSetOf<Uri>()
            input.clipData?.let { clip ->
                repeat(clip.itemCount) { clip.getItemAt(it).uri?.let(uris::add) }
            }
            if (input.action == Intent.ACTION_SEND_MULTIPLE)
                uris.addAll(input.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty())
            else input.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)?.let(uris::add)
            stage(uris.toList(), input.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString())
        } catch (_: Exception) { note = "无法读取分享内容" }
        setIntent(Intent())
    }

    private fun stage(uris: List<Uri>, text: String?) {
        val task = lifecycleScope.launch(start = CoroutineStart.LAZY) {
            try {
                for (uri in uris.distinct()) {
                    val file = withContext(Dispatchers.IO) {
                        require(uri.scheme == "content" && uri.authority != "$packageName.files")
                        val name = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME),
                            null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
                            ?.substringAfterLast('/')?.takeUnless { it.isBlank() || it == "." || it == ".." } ?: "File"
                        val dest = destination(name)
                        try {
                            requireNotNull(contentResolver.openInputStream(uri)).use { input ->
                                dest.outputStream().use { output ->
                                    val buffer = ByteArray(256 * 1024)
                                    while (true) {
                                        ensureActive()
                                        val n = input.read(buffer)
                                        if (n < 0) break
                                        output.write(buffer, 0, n)
                                    }
                                }
                            }
                            dest
                        } catch (e: Exception) { dest.delete(); throw e }
                    }
                    files.add(file)
                }
                if (!text.isNullOrBlank()) files.add(withContext(Dispatchers.IO) {
                    destination("Message.txt").apply { writeText(text) }
                })
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { note = "请检查读取权限与可用空间，再次分享" }
            finally { imports.remove(coroutineContext.job) }
        }
        imports.add(task)
        task.start()
    }

    private fun destination(name: String): File {
        val dir = File(cacheDir, "shares/${UUID.randomUUID()}")
        check(dir.mkdirs())
        return File(dir, name)
    }

    private fun export(path: String) {
        val uri = FileProvider.getUriForFile(this, "$packageName.files", File(path))
        startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("*/*")
            .putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), null))
    }

    @Composable private fun Screen() {
        val s = snapshot
        var confirmation by remember { mutableStateOf<Pair<String, List<File>>?>(null) }
        Surface(Modifier.fillMaxSize()) {
            LazyColumn(Modifier.safeDrawingPadding().padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item {
                    Text("Portal", style = MaterialTheme.typography.headlineLarge)
                    Text(s.optString("name") + " · " + s.optString("status"))
                    OutlinedButton(onClick = { picker.launch(arrayOf("*/*")) }) { Text("添加文件") }
                    if (note.isNotEmpty()) TextButton(onClick = { note = "" }) { Text(note) }
                    if (imports.isNotEmpty()) {
                        LinearProgressIndicator()
                        TextButton(onClick = { imports.toList().forEach { it.cancel() } }) { Text("取消导入") }
                    }
                    if (files.isNotEmpty()) Text("待发送 · ${files.size}")
                }
                files.forEach { file ->
                    item {
                        Row {
                            Text(file.name, Modifier.weight(1f))
                            TextButton(onClick = { files.remove(file); file.delete() }) { Text("移除") }
                        }
                    }
                }
                item {
                    when (s.optString("phase")) {
                        "idle" -> {
                            Text("附近的设备", style = MaterialTheme.typography.titleLarge)
                            if (!s.isNull("dialError")) Text(s.getString("dialError"))
                            if (s.rows("peers").isEmpty()) Text("请在同一 Wi-Fi 打开 Portal")
                            s.rows("peers").forEach { peer ->
                                Button(onClick = { call("connect", "peer" to peer.getString("id")) }) {
                                    Text(peer.getString("name"))
                                }
                            }
                        }
                        "pending" -> {
                            Text("核对验证码  " + s.optString("code"), style = MaterialTheme.typography.titleLarge)
                            if (s.optBoolean("outgoing")) Text("等待对方允许")
                            else if (s.optString("code").length == 4)
                                Button(onClick = { call("approve") }) { Text("允许连接") }
                        }
                        "ready" -> {
                            Text("已连接 · " + s.optString("peer"))
                            if (files.isNotEmpty()) Button(enabled = imports.isEmpty(), onClick = {
                                confirmation = s.getString("id") to files.toList()
                            }) { Text("发送给已连接设备") }
                            (s.optJSONObject("sending") ?: s.optJSONObject("receiving"))?.let {
                                Text(it.optString("name") + " · " + it.optLong("bytes") + " / " + it.optLong("size"))
                            }
                            s.rows("files").forEach { file ->
                                val name = file.getString("name")
                                if (!file.isNull("saved")) TextButton(onClick = { export(file.getString("saved")) }) { Text("已保存 · $name") }
                                else if (file.optString("source") == "remote")
                                    Button(onClick = { call("download", "file" to file.getString("id")) }) { Text("接收 · $name") }
                                else Text(name)
                            }
                        }
                        else -> Text("正在连接…")
                    }
                    if (s.has("id")) TextButton(onClick = { call("end") }) { Text("断开") }
                }
            }
        }
        confirmation?.let { (id, batch) ->
            AlertDialog(onDismissRequest = { confirmation = null },
                title = { Text("确认共享 ${batch.size} 项？") },
                confirmButton = { Button(onClick = {
                    if (id == snapshot.optString("id") && call("share", "id" to id,
                            "paths" to JSONArray(batch.map { it.path }))) {
                        activeFiles.addAll(batch)
                        files.removeAll(batch.toSet())
                    }
                    confirmation = null
                }) { Text("确认发送") } },
                dismissButton = { TextButton(onClick = { confirmation = null }) { Text("取消") } })
        }
    }
}
