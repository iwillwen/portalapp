package link.portalapp.share

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.semantics.*
import androidx.compose.foundation.Image
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.FilterQuality
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import com.journeyapps.barcodescanner.BarcodeEncoder
import com.google.zxing.BarcodeFormat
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
    private val activeFiles = mutableMapOf<String,File>()
    private val interrupted = mutableStateListOf<File>()
    private val unread = mutableStateListOf<Uri>()
    private var external by mutableStateOf(false)
    private var discover by mutableStateOf(false)
    private val scanner = registerForActivityResult(ScanContract()) { result ->
        if (result.contents != null) call("scan", "url" to result.contents)
        else if (result.originalIntent?.getBooleanExtra("MISSING_CAMERA_PERMISSION",false)==true)
            note = "相机权限未开启，仍可让对方扫描本机二维码。"
    }
    private fun browse(enabled:Boolean) {
        discover = enabled
        if (enabled) {
            runCatching { if (!multicast.isHeld) multicast.acquire() }.onFailure { note = "请允许局域网访问" }
        } else if (multicast.isHeld) multicast.release()
        call("discover","enabled" to enabled)
    }
    private var abandoned by mutableStateOf(false)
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
        for (item in result.rows("files")) {
            if (item.optBoolean("done")) activeFiles.remove(item.optString("id"))
        }
        if (result.optString("phase") != "ready" && activeFiles.isNotEmpty()) {
            interrupted.addAll(activeFiles.values.filter { it.isFile })
            activeFiles.clear()
        }
        if (abandoned && result.optBoolean("outgoing") && result.has("id")) {
            abandoned = false
            snapshot = result
            return call("end")
        }
        if (result.optString("phase") == "idle") abandoned = false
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
        external = state?.getBoolean("external") == true
        accept(intent)
        setContent {
            val colors = if (isSystemInDarkTheme()) darkColorScheme(primary = Color(0xFF8ACFFF),
                onPrimary = Color(0xFF002F4C),surface = Color(0xFF101418),surfaceContainerLow = Color(0xFF19242E))
                else lightColorScheme(primary = Color(0xFF0062A9), surface = Color.White,
                    surfaceContainerLow = Color(0xFFEAF3FA))
            MaterialTheme(colorScheme = colors) {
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
        out.putBoolean("external", external)
        out.putStringArrayList("queue", ArrayList(files.map { it.path }))
        super.onSaveInstanceState(out)
    }

    override fun onStart() {
        super.onStart()
        if (discover) browse(true)
    }
    override fun onStop() {
        if (multicast.isHeld) multicast.release()
        if (discover) call("discover","enabled" to false)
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
        external = true
        if (discover) browse(false)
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
                    try {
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
                    unread.remove(uri)
                    } catch (e: CancellationException) { throw e }
                    catch (_: Exception) { if (uri !in unread) unread.add(uri) }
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

    private fun disconnect() {
        activeFiles.clear()
        if (snapshot.optString("phase") == "dialing") abandoned = true
        else call("end")
    }

    @Composable private fun Mark() {
        Canvas(Modifier.size(42.dp)) {
            val u = size.width / 42
            listOf(Color(0xFF0095FF), Color(0xFFFF9500)).forEachIndexed { i, color ->
                val c = (17 + i * 8) * u
                rotate(45f, Offset(c,c)) {
                    drawOval(color, Offset(c - 9*u,c - 18*u), Size(18*u,36*u), style = Stroke(3*u))
                }
            }
        }
    }

    @Composable private fun Primary(label: String, enabled: Boolean = true, action: () -> Unit) {
        Button(onClick = action, enabled = enabled, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)) {
            Text(label, style = MaterialTheme.typography.titleMedium)
        }
    }

    @Composable private fun Screen() {
        val s = snapshot
        val phase = s.optString("phase")
        val incoming = phase == "pending" && !s.optBoolean("outgoing")
        val transfer = s.optJSONObject("sending") ?: s.optJSONObject("receiving")
        val theme = MaterialTheme.typography
        val colors = MaterialTheme.colorScheme
        var expanded by remember { mutableStateOf(false) }
        var confirm by remember { mutableStateOf<Pair<String,List<File>>?>(null) }
        val title = when (phase) {
            "pending" -> if (incoming) "收到连接请求" else "核对连接码"
            "dialing" -> if (abandoned) "正在取消" else "正在连接"
            "ready" -> when {
                transfer != null -> if (s.isNull("sending")) "正在接收" else "正在发送"
                s.rows("files").isNotEmpty() -> "传输文件"
                else -> "已连接"
            }
            else -> if (files.isEmpty() && !external) "发送与接收" else "待发送"
        }
        BackHandler(phase in listOf("pending","dialing","ready") && confirm == null) { disconnect() }
        val selection: @Composable () -> Unit = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (imports.isNotEmpty()) {
                    LinearProgressIndicator(Modifier.fillMaxWidth())
                    TextButton(onClick = { imports.toList().forEach { it.cancel() } }) { Text("取消导入") }
                }
                if (unread.isNotEmpty()) {
                    Text("${unread.size} 项无法读取，其他内容已保留。请检查权限和可用空间。", color = colors.error)
                    TextButton(enabled = imports.isEmpty(), onClick = { stage(unread.toList(), null) }) { Text("重试未读取的项目") }
                }
                if (files.isNotEmpty()) {
                    Surface(onClick = { expanded = !expanded }, shape = RoundedCornerShape(16.dp),
                        color = colors.surfaceContainerLow, modifier = Modifier.fillMaxWidth()
                            .semantics { stateDescription = if (expanded) "已展开" else "已折叠" }) {
                        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text("${files.size} 个文件", style = theme.titleMedium)
                            Text(files.take(2).joinToString("、") { it.name }, maxLines = 2,
                                overflow = TextOverflow.Ellipsis, style = theme.bodyMedium)
                            Text(if (expanded) "收起" else "查看内容", color = colors.primary)
                        }
                    }
                    if (expanded) files.toList().forEach { file ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(file.name,Modifier.weight(1f))
                            TextButton(onClick = { files.remove(file); file.delete() },
                                modifier = Modifier.semantics { contentDescription = "移除 " + file.name }) { Text("移除") }
                        }
                    }
                }
                if (phase == "idle" && interrupted.isEmpty() && !external) {
                    if (files.isEmpty()) OutlinedButton(onClick = { picker.launch(arrayOf("*/*")) },modifier=Modifier.fillMaxWidth().heightIn(min=48.dp)) { Text("选择文件") }
                    else TextButton(onClick = { picker.launch(arrayOf("*/*")) }) { Text("继续添加") }
                }
                if (!external && phase == "ready" && transfer == null) {
                    TextButton(onClick = { picker.launch(arrayOf("*/*")) }) { Text("添加文件") }
                }
                if (interrupted.isNotEmpty()) {
                    Text("连接中断，${interrupted.size} 项未确认传完。")
                    TextButton(onClick = { files.addAll(interrupted); interrupted.clear() }) { Text("放回待发送列表") }
                    TextButton(onClick = { interrupted.clear() }) { Text("忽略") }
                }
            }
        }
        val connection: @Composable () -> Unit = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (!s.isNull("peer")) Text(s.getString("peer"), style = theme.titleLarge)
                when (phase) {
                    "idle" -> {
                        if (!s.isNull("dialError")) Text(s.getString("dialError"), color = colors.error)
                        TabRow(selectedTabIndex = if (discover) 1 else 0) {
                            Tab(selected = !discover,onClick = { browse(false) },text = { Text("扫码") })
                            Tab(selected = discover,onClick = { browse(true) },text = { Text("发现") })
                        }
                        if (!discover) {
                            Column(Modifier.fillMaxWidth(),horizontalAlignment=Alignment.CenterHorizontally,
                                verticalArrangement=Arrangement.spacedBy(10.dp)) {
                                if (!s.isNull("invite")) {
                                    val link = s.getString("invite")
                                    val bitmap = remember(link) {
                                        BarcodeEncoder().encodeBitmap(link,BarcodeFormat.QR_CODE,900,900).asImageBitmap()
                                    }
                                    Image(bitmap,"本机配对二维码，请另一台设备扫描", Modifier.size(252.dp),
                                        filterQuality = FilterQuality.None)
                                    Text("等待对方扫码",style=theme.titleLarge,fontWeight=FontWeight.Bold)
                                    Text("在另一台设备上用 Portal 扫描此码",style=theme.bodyMedium)
                                } else {
                                    CircularProgressIndicator()
                                    Text("正在准备二维码，请检查 Wi-Fi 连接")
                                }
                                TextButton(onClick = {
                                    scanner.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                                        .setOrientationLocked(false).setBeepEnabled(false).setPrompt("扫描 Portal 二维码"))
                                }) { Text("扫一扫",style=theme.titleMedium) }
                            }
                        } else {
                            Text("附近的设备", style = theme.titleMedium)
                            if (s.rows("peers").isEmpty()) {
                                Text("正在查找设备…")
                                Text("请在另一台设备上打开 Portal，并连接同一 Wi-Fi。")
                                TextButton(onClick = { startActivity(Intent(android.provider.Settings.ACTION_WIFI_SETTINGS)) }) { Text("检查 Wi-Fi") }
                            }
                            s.rows("peers").forEach { peer ->
                                ListItem(headlineContent = { Text(peer.getString("name"),style = theme.titleMedium) },
                                    leadingContent = { Surface(shape = RoundedCornerShape(14.dp),color = colors.surfaceContainerLow) {
                                        Text(peer.getString("name").take(1), Modifier.padding(14.dp),color = colors.primary)
                                    } }, modifier = Modifier.clickable(onClickLabel = "连接设备") {
                                        call("connect", "peer" to peer.getString("id"))
                                    })
                                HorizontalDivider()
                            }
                        }
                    }
                    "pending" -> {
                        Text("确认两台设备显示相同的四位数字。")
                        val code = s.optString("code")
                        Text(code.chunked(1).joinToString(" "),style = theme.displayMedium,
                            modifier = Modifier.semantics { contentDescription = code.chunked(1).joinToString(" ") })
                        if (incoming) Primary("允许连接",code.length == 4) { call("approve") }
                        else Text("等待对方允许连接")
                    }
                    "ready" -> {
                        transfer?.let {
                            val progress = (it.optLong("bytes").toFloat()/it.optLong("size").coerceAtLeast(1)).coerceIn(0f,1f)
                            Text(it.optString("name") + " · " + (progress*100).toInt() + "%")
                            LinearProgressIndicator(progress = { progress }, modifier = Modifier.fillMaxWidth())
                        }
                        s.rows("files").forEach { file ->
                            val name = file.getString("name")
                            when {
                                !file.isNull("saved") -> TextButton(onClick = { export(file.getString("saved")) }) { Text("已保存 · $name") }
                                file.optString("source") == "remote" -> OutlinedButton(enabled = s.isNull("receiving"),
                                    onClick = { call("download","file" to file.getString("id")) }) { Text("接收 · $name") }
                                else -> Text((if (file.optBoolean("done")) "已传完 · " else "已共享 · ") + name)
                            }
                        }
                        if (files.isNotEmpty()) Primary("发送 ${files.size} 项", imports.isEmpty() && transfer == null) {
                            confirm = s.getString("id") to files.toList()
                        } else if (s.rows("files").isEmpty()) Text("等待对方共享文件")
                    }
                    else -> LinearProgressIndicator()
                }
                if (phase != "idle" && !abandoned) TextButton(onClick = { disconnect() }) {
                    Text(if (incoming) "拒绝" else if (transfer != null) "取消传输并断开" else "取消连接",color = colors.error)
                }
            }
        }
        Surface(Modifier.fillMaxSize()) {
            BoxWithConstraints(Modifier.safeDrawingPadding(), contentAlignment = Alignment.TopCenter) {
                val wide = maxWidth >= 720.dp && LocalDensity.current.fontScale < 1.4f
                LazyColumn(Modifier.widthIn(max = 960.dp).fillMaxWidth(),contentPadding = PaddingValues(22.dp),
                    verticalArrangement = Arrangement.spacedBy(20.dp)) {
                    item { Row(verticalAlignment = Alignment.CenterVertically) {
                        Mark()
                        Text("Portal",Modifier.padding(start = 10.dp).weight(1f),style = theme.headlineSmall,fontWeight = FontWeight.Bold)
                        if (external) TextButton(onClick = { disconnect(); finish() }) { Text("关闭") }
                        else Text(s.optString("name"),style = theme.bodyMedium)
                    } }
                    item { Text(title,Modifier.semantics { heading() },style = theme.headlineLarge,fontWeight = FontWeight.Bold) }
                    if (note.isNotEmpty()) item {
                        Text(note,color = colors.error)
                        TextButton(onClick = { note = "" }) { Text("知道了") }
                    }
                    if (wide && (phase == "idle" || files.isNotEmpty())) item {
                        Row(horizontalArrangement = Arrangement.spacedBy(32.dp)) {
                            Box(Modifier.weight(1f)) { selection() }
                            Box(Modifier.weight(1f)) { connection() }
                        }
                    } else if (incoming || files.isEmpty()) {
                        item { connection() }; item { selection() }
                    } else {
                        item { selection() }; item { connection() }
                    }
                }
            }
        }
        confirm?.let { (id,batch) ->
            AlertDialog(onDismissRequest = { confirm=null },title = { Text("发送给 ${s.optString("peer","已连接设备")}？") },
                text = { Text("对方将可以下载这 ${batch.size} 项内容。") },
                confirmButton = { Button(onClick = {
                    val before=s.rows("files").map { it.getString("id") }.toSet()
                    if (id==snapshot.optString("id") && batch==files.toList() &&
                        call("share","id" to id,"paths" to JSONArray(batch.map { it.path }))) {
                        val ids=snapshot.rows("files").filter { it.optString("source")!="remote" }
                            .map { it.getString("id") }.filterNot { it in before }
                        activeFiles.putAll(ids.zip(batch))
                        files.removeAll(batch.toSet())
                    }
                    confirm=null
                }) { Text("确认发送") } },dismissButton = { TextButton(onClick = { confirm=null }) { Text("取消") } })
        }
    }
}
