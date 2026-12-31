package link.portalapp.share

import ui.feice.mochi.theme.MochiTheme
import ui.feice.mochi.basic.MochiTextField
import androidx.compose.animation.*
import androidx.compose.animation.core.tween
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import ui.feice.mochi.basic.MochiButton
import ui.feice.mochi.basic.MochiButtonDefaults
import ui.feice.mochi.basic.MochiSurface
import ui.feice.mochi.basic.MochiSegmentedControl
import ui.feice.mochi.basic.MochiSegmentedDefaults
import kotlinx.collections.immutable.persistentListOf
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.draw.clip
import android.text.format.Formatter
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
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
import android.view.DragEvent
import android.view.View
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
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
    private val preferences by lazy { getSharedPreferences("portal", MODE_PRIVATE) }
    private var language by mutableStateOf("system")
    private val catalog by lazy { JSONObject(assets.open("portal-strings.json").bufferedReader().use { it.readText() }) }
    private fun tr(key:String):String {
        val locale = if(language=="system") resources.configuration.locales[0].toLanguageTag() else language
        val index = when {
            !locale.startsWith("zh") -> 0
            listOf("Hant","TW","HK","MO").any { locale.contains(it) } -> 1
            else -> 2
        }
        return catalog.optJSONArray(key)?.optString(index,key) ?: key
    }
    private var settingsOpen by mutableStateOf(false)
    private val scanner = registerForActivityResult(ScanContract()) { result ->
        if (result.contents != null) call("scan", "url" to result.contents)
        else if (result.originalIntent?.getBooleanExtra("MISSING_CAMERA_PERMISSION",false)==true)
            note = tr("相机权限未开启，仍可让对方扫描本机二维码。")
    }
    private fun browse(enabled:Boolean) {
        discover = enabled
        if (enabled) {
            runCatching { if (!multicast.isHeld) multicast.acquire() }.onFailure { note = tr("请允许局域网访问") }
        } else if (multicast.isHeld) multicast.release()
        call("discover","enabled" to enabled)
    }
    private var abandoned by mutableStateOf(false)
    private val stageRoot by lazy { File(cacheDir, "shares") }
    private val multicast by lazy {
        applicationContext.getSystemService(WifiManager::class.java).createMulticastLock("Portal")
    }
    private val imagePicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) lifecycleScope.launch {
            val link = withContext(Dispatchers.IO) {
                runCatching {
                    val options = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true; inSampleSize = 1 }
                    contentResolver.openInputStream(uri)?.use { android.graphics.BitmapFactory.decodeStream(it,null,options) }
                    while (maxOf(options.outWidth, options.outHeight) / options.inSampleSize > 2048) options.inSampleSize *= 2
                    options.inJustDecodeBounds = false
                    val image = contentResolver.openInputStream(uri)?.use { android.graphics.BitmapFactory.decodeStream(it,null,options) } ?: error("image")
                    val data = IntArray(image.width * image.height)
                    image.getPixels(data,0,image.width,0,0,image.width,image.height)
                    val source = com.google.zxing.RGBLuminanceSource(image.width,image.height,data)
                    com.google.zxing.qrcode.QRCodeReader().decode(com.google.zxing.BinaryBitmap(com.google.zxing.common.HybridBinarizer(source))).text
                }.getOrNull()
            }
            if (link == null) note = tr("未识别到二维码，请换一张图片") else call("scan","url" to link)
        }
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
        language = preferences.getString("language","system") ?: "system"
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
                else lightColorScheme(primary = Color(0xFF0865E8), surface = Color.White,
                    surfaceContainerLow = Color(0xFFEAF3FA))
            MaterialTheme(colorScheme = colors) {
                LaunchedEffect(Unit) {
                    while (isActive) {
                        call("view")
                        delay(500)
                    }
                }
                MochiTheme { Screen() }
            }
        }
        findViewById<View>(android.R.id.content).setOnDragListener { _, event ->
            when (event.action) {
                DragEvent.ACTION_DRAG_STARTED -> event.clipDescription?.hasMimeType("*/*") == true
                DragEvent.ACTION_DROP -> receiveDrop(event)
                else -> true
            }
        }
    }

    // Keep temporary URI grants until staging has finished, including cancellation.
    private fun receiveDrop(event: DragEvent): Boolean {
        val clip = event.clipData ?: return false
        val uris = linkedSetOf<Uri>()
        val texts = mutableListOf<String>()
        repeat(clip.itemCount) { index ->
            val item = clip.getItemAt(index)
            val uri = item.uri
            if (uri == null) {
                item.text?.toString()?.takeIf { it.isNotBlank() }?.let(texts::add)
            } else if (uri.scheme == "content" && uri.authority != "$packageName.files") {
                uris.add(uri)
            }
        }
        if (uris.isEmpty() && texts.isEmpty()) return false
        val grant = if (uris.isEmpty()) null else requestDragAndDropPermissions(event)
        if (discover) browse(false)
        stage(uris.toList(), texts.joinToString("\n")).invokeOnCompletion { grant?.release() }
        return true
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
        } catch (_: Exception) { note = tr("无法读取分享内容") }
        setIntent(Intent())
    }

    private fun stage(uris: List<Uri>, text: String?): Job {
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
            catch (_: Exception) { note = tr("请检查读取权限与可用空间，再次分享") }
            finally { imports.remove(coroutineContext.job) }
        }
        imports.add(task)
        task.start()
        return task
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

    @Composable private fun FileRow(name:String, bytes:Long, info:String = "", action:@Composable () -> Unit) {
        val kind = name.substringAfterLast('.', "FILE").uppercase().take(5)
        val tint = when(kind) {
            "JPG","HEIC","PNG" -> Color(0xFF098572)
            "MOV","MP4" -> Color(0xFF7360CD)
            else -> Color(0xFFD85A1A)
        }
        Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(14.dp)) {
            Box(Modifier.size(50.dp).background(tint.copy(alpha=.12f),RoundedCornerShape(13.dp)),contentAlignment=Alignment.Center) {
                Text(kind,style=MaterialTheme.typography.labelSmall,color=if(isSystemInDarkTheme()) Color.White else tint)
            }
            Column(Modifier.weight(1f)) {
                Text(name,style=MaterialTheme.typography.titleMedium,maxLines=2,overflow=TextOverflow.Ellipsis)
                Text(info + Formatter.formatFileSize(this@Main,bytes),style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)
            }
            action()
        }
    }

    @Composable private fun Caption(symbol:Int, label:String) {
        Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(8.dp)) {
            Icon(painterResource(symbol),contentDescription=null,modifier=Modifier.size(21.dp))
            Text(label,style=MaterialTheme.typography.titleMedium)
        }
    }

    @Composable private fun Primary(label: String, enabled: Boolean = true, symbol:Int = R.drawable.ic_send, action: () -> Unit) {
        val palette = MaterialTheme.colorScheme
        MochiButton(onClick = action, cornerRadius = 18.dp, enabled = enabled,
            colors = MochiButtonDefaults.colors().copy(container=palette.primary,content=palette.onPrimary),
            modifier = Modifier.fillMaxWidth(), minHeight=54.dp) {
            CompositionLocalProvider(LocalContentColor provides if (enabled) palette.onPrimary else palette.onSurface.copy(alpha=.45f)) {
                Caption(symbol,label)
            }
        }
    }

    @Composable private fun Settings() {
        var editing by remember { mutableStateOf(false) }
        var page by remember { mutableStateOf("设置") }
        var suffix by remember { mutableStateOf(snapshot.optString("name").removePrefix("Portal-")) }
        var feedback by remember { mutableStateOf("") }
        val valid = suffix.matches(Regex("[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,30}[a-zA-Z0-9])?"))
        val theme = MaterialTheme.typography
        val colors = MaterialTheme.colorScheme
        val version = packageManager.getPackageInfo(packageName,0).versionName
        fun back() { if(editing) editing=false else if(page=="设置") settingsOpen=false else page="设置"; feedback="" }
        var confirmClean by remember { mutableStateOf(false) }
        BackHandler(enabled=settingsOpen) { back() }
        if(confirmClean) AlertDialog(onDismissRequest={confirmClean=false},
            title={Text(tr("清理发送缓存？"))},text={Text(tr("待发送和已接收的文件都会保留。"))},
            dismissButton={TextButton(onClick={confirmClean=false}){Text(tr("取消"))}},
            confirmButton={TextButton(onClick={
                confirmClean=false
                            val keep=(files+interrupted+activeFiles.values).map { it.parentFile }.toSet()
                            val unused=stageRoot.listFiles().orEmpty().filter { it.isDirectory && it !in keep && runCatching{UUID.fromString(it.name)}.isSuccess }
                            feedback=if(unused.all { it.deleteRecursively() }) tr("已清理发送缓存") else tr("部分缓存无法清理")
            }){Text(tr("清理"))}})
        AnimatedContent(targetState=page,transitionSpec={
            val direction=if(targetState=="设置") -1 else 1
            (slideInHorizontally(tween(250)){it*direction/3}+fadeIn(tween(200))) togetherWith
                (slideOutHorizontally(tween(220)){-it*direction/4}+fadeOut(tween(150)))
        },label="设置详情导航") { shown ->
        Surface(Modifier.fillMaxSize()) {
            LazyColumn(Modifier.safeDrawingPadding().imePadding().widthIn(max=540.dp),
                contentPadding=PaddingValues(horizontal=22.dp,vertical=12.dp),
                horizontalAlignment=Alignment.CenterHorizontally) {
                item { Box(Modifier.fillMaxWidth().height(56.dp),contentAlignment=Alignment.Center) {
                    IconButton(onClick={back()},modifier=Modifier.align(Alignment.CenterStart)) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack,tr("返回"))
                    }
                    Text(tr(shown),style=theme.titleLarge)
                } }
                when(shown) {
                    "设置" -> {
                        item {
                            Spacer(Modifier.height(30.dp))
                            Image(painterResource(R.drawable.rings),null,Modifier.size(76.dp))
                            Column(Modifier.fillMaxWidth().animateContentSize(tween(160)),horizontalAlignment=Alignment.CenterHorizontally) {
                            if (editing) {
                                val focus=remember { FocusRequester() }
                                fun save(value:String) {
                                    if(call("rename","suffix" to value)) { editing=false; feedback="" } else feedback=note
                                }
                                MochiTextField(value=suffix,onValueChange={suffix=it},
                                    modifier=Modifier.fillMaxWidth().padding(top=14.dp).focusRequester(focus),
                                    leading={ Text("Portal-",color=colors.onSurfaceVariant) },
                                    selectAllOnFocus=true, keyboardOptions=KeyboardOptions(imeAction=ImeAction.Done),
                                    keyboardActions=KeyboardActions(onDone={if(valid) save(suffix)}),
                                    error=if(valid) null else tr("限 1–32 位英文字母、数字或中间连字符"))
                                LaunchedEffect(Unit) { focus.requestFocus() }
                                Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically) {
                                    TextButton(onClick={save("")}) {Text(tr("恢复默认"))}
                                    Spacer(Modifier.weight(1f))
                                    TextButton(onClick={editing=false}) {Text(tr("取消"))}
                                    TextButton(enabled=valid,onClick={save(suffix)}) {Text(tr("保存"))}
                                }
                            } else {
                                Column(Modifier.fillMaxWidth().clickable(onClickLabel=tr("编辑设备名称")){
                                    suffix=snapshot.optString("name").removePrefix("Portal-");editing=true
                                },horizontalAlignment=Alignment.CenterHorizontally) {
                                    Text(snapshot.optString("name"),Modifier.padding(top=16.dp),style=theme.headlineSmall,
                                        fontWeight=FontWeight.Bold,maxLines=2,overflow=TextOverflow.Ellipsis,
                                        textAlign=androidx.compose.ui.text.style.TextAlign.Center)
                                    Row(Modifier.height(44.dp),verticalAlignment=Alignment.CenterVertically) {
                                        Icon(Icons.Default.Edit,null,Modifier.size(17.dp),tint=colors.primary)
                                        Spacer(Modifier.width(7.dp));Text(tr("编辑设备名称"),color=colors.primary)
                                    }
                                }
                            }
                            }
                            Spacer(Modifier.height(22.dp))
                        }
                        item { HorizontalDivider();Spacer(Modifier.height(10.dp)) }
                        listOf("语言" to Icons.Default.Settings,"隐私与权限" to Icons.Default.Lock,"传输记录" to Icons.Default.List,"关于 Portal" to Icons.Default.Info).forEach { (label,symbol) ->
                            item {
                                if(label=="关于 Portal") {Spacer(Modifier.height(10.dp));HorizontalDivider()}
                                Row(Modifier.fillMaxWidth().clickable{editing=false;page=label}.heightIn(min=62.dp),verticalAlignment=Alignment.CenterVertically) {
                                    Icon(symbol,null,Modifier.size(22.dp))
                                    Text(tr(label),Modifier.weight(1f).padding(start=15.dp),style=theme.titleMedium)
                                    if(label=="关于 Portal") Text(version.orEmpty(),style=theme.bodyMedium,color=colors.onSurfaceVariant)
                                    Icon(Icons.Default.KeyboardArrowRight,null,tint=colors.onSurfaceVariant)
                                }
                            }
                        }
                    }
                    "语言" -> item {
                        listOf("system" to tr("跟随系统"),"zh-CN" to "简体中文","zh-TW" to "繁體中文","en" to "English").forEach { (key,name) ->
                            Row(Modifier.fillMaxWidth().clickable {
                                preferences.edit().putString("language",key).apply()
                                language=key
                            }.heightIn(min=58.dp), verticalAlignment=Alignment.CenterVertically) {
                                RadioButton(selected=language==key,onClick=null)
                                Text(name,Modifier.padding(start=12.dp))
                            }
                        }
                    }
                    "隐私与权限" -> item { Text(tr("POLICY"),Modifier.padding(top=16.dp)) }
                    "传输记录" -> item {
                        Text(tr("断开后自动清空本次记录。清理仅移除不再使用的发送缓存，保留待发送和已接收的文件。"),Modifier.padding(vertical=22.dp))
                        TextButton(enabled=imports.isEmpty(),onClick={
                            confirmClean=true
                        }) { Text(tr("清理发送缓存")) }
                    }
                    else -> item {
                        Image(painterResource(R.drawable.rings),null,Modifier.padding(top=40.dp).size(76.dp))
                        Text("Portal  "+version,Modifier.padding(top=16.dp),style=theme.titleLarge)
                        Text(tr("扫码，在设备间直接传输文件。"),Modifier.padding(top=12.dp))
                    }
                }
                if(feedback.isNotBlank()) item { Text(feedback) }
            }
            }
        }
    }

    @Composable private fun Screen() {
        val phase = snapshot.optString("phase")
        LaunchedEffect(phase) { if(phase!="idle") settingsOpen=false }
        AnimatedContent(targetState=settingsOpen && phase=="idle",transitionSpec={
            val direction = if(targetState) 1 else -1
            (slideInHorizontally(tween(250)){it*direction/3}+fadeIn(tween(200))) togetherWith
                (slideOutHorizontally(tween(220)){-it*direction/4}+fadeOut(tween(150)))
        },label="设置导航") { open ->
            if(open) Settings() else Home()
        }
    }
    @Composable private fun Home() {

        val s = snapshot
        val phase = s.optString("phase")
        val incoming = phase == "pending" && !s.optBoolean("outgoing")
        val transfer = s.optJSONObject("sending") ?: s.optJSONObject("receiving")
        val theme = MaterialTheme.typography
        val colors = MaterialTheme.colorScheme
        var expanded by remember { mutableStateOf(false) }
        val title = when (phase) {
            "pending" -> if (incoming) tr("收到连接请求") else tr("核对连接码")
            "dialing" -> if (abandoned) tr("正在取消") else tr("正在连接")
            "ready" -> when {
                transfer != null -> if (s.isNull("sending")) tr("正在接收") else tr("正在发送")
                s.rows("files").isNotEmpty() -> tr("传输文件")
                else -> tr("已连接")
            }
            else -> if (files.isEmpty() && !external) tr("发送与接收") else tr("待发送")
        }
        BackHandler(phase in listOf("pending","dialing","ready")) { disconnect() }
        val selection: @Composable () -> Unit = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (imports.isNotEmpty()) {
                    LinearProgressIndicator(Modifier.fillMaxWidth())
                    TextButton(onClick = { imports.toList().forEach { it.cancel() } }) { Text(tr("取消导入")) }
                }
                if (unread.isNotEmpty()) {
                    Text(tr("无法读取部分项目，请检查权限和空间。"), color = colors.error)
                    TextButton(enabled = imports.isEmpty(), onClick = { stage(unread.toList(), null) }) { Text(tr("重试未读取的项目")) }
                }
                if (files.isNotEmpty() && phase != "ready") {
                    MochiSurface(onClick = { expanded = !expanded }, shape = RoundedCornerShape(16.dp),
                        color = colors.surfaceContainerLow, modifier = Modifier.fillMaxWidth()
                            .semantics { stateDescription = if (expanded) tr("已展开") else tr("已折叠") }) {
                        Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("${files.size} "+tr("项"), style = theme.titleMedium)
                            Text(files.take(2).joinToString("、") { it.name }, modifier = Modifier.weight(1f), maxLines = 1,
                                overflow = TextOverflow.Ellipsis, style = theme.bodyMedium)
                            Text(if (expanded) tr("收起") else tr("查看"), color = colors.primary)
                        }
                    }
                    if (expanded) files.toList().forEach { file ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(file.name,Modifier.weight(1f))
                            TextButton(onClick = { files.remove(file); file.delete() },
                                modifier = Modifier.semantics { contentDescription = tr("移除 ") + file.name }) { Text(tr("移除")) }
                        }
                    }
                }
                if (phase == "idle" && interrupted.isEmpty() && !external) {
                    if (files.isEmpty()) TextButton(onClick = { picker.launch(arrayOf("*/*")) },modifier=Modifier.fillMaxWidth().heightIn(min=48.dp)) { Caption(R.drawable.ic_add,tr("添加文件")) }
                    else TextButton(onClick = { picker.launch(arrayOf("*/*")) }) { Text(tr("继续添加")) }
                }
                if (interrupted.isNotEmpty()) {
                    Text(tr("连接中断")+" · ${interrupted.size} "+tr("项未确认传完。"))
                    TextButton(onClick = { files.addAll(interrupted); interrupted.clear() }) { Text(tr("放回待发送列表")) }
                    TextButton(onClick = { interrupted.clear() }) { Text(tr("忽略")) }
                }
            }
        }
        val connection: @Composable () -> Unit = {
            AnimatedContent(targetState=s,contentKey={ it.optString("phase") },
                transitionSpec={fadeIn(tween(200)) togetherWith fadeOut(tween(120))},label="连接状态") { s ->
            val phase=s.optString("phase")
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val offered = s.rows("files").filter { it.optString("source") == "remote" && it.isNull("saved") }
                if (phase == "ready" && (files.isNotEmpty() || offered.isNotEmpty())) {
                    Text(if (files.isNotEmpty()) tr("待发送") else tr("收到文件"), style=theme.headlineLarge,fontWeight=FontWeight.Bold)
                }
                if (!s.isNull("peer")) {
                    Column(Modifier.fillMaxWidth().background(colors.primary.copy(alpha=.09f),RoundedCornerShape(20.dp)).padding(18.dp)) {
                        Caption(R.drawable.ic_device,s.getString("peer"))
                        if (phase == "ready") Text(tr("●  已连接"),style=theme.bodyMedium,color=colors.primary)
                    }
                }
                when (phase) {
                    "idle" -> {
                        if (!s.isNull("dialError")) Text(tr(s.getString("dialError")), color = colors.error)
                        Box(Modifier.fillMaxWidth(),contentAlignment=Alignment.Center) {
                            MochiSegmentedControl(
                                selectedIndex=if (discover) 1 else 0, onSelect={ browse(it == 1) },
                                items=persistentListOf(tr("　　扫码"),tr("　　发现")), modifier=Modifier.fillMaxWidth(),
                                colors=MochiSegmentedDefaults.colors(track=colors.surfaceContainerLow,thumb=colors.surface,
                                    selectedContent=colors.onSurface,content=colors.onSurface),
                                behavior=MochiSegmentedDefaults.behavior(height=48.dp,gel=.25f,trail=.15f,pressScale=1.02f)
                            )
                            Row(Modifier.fillMaxWidth()) {
                                listOf(R.drawable.ic_scan,R.drawable.ic_nearby).forEach { symbol ->
                                    Box(Modifier.weight(1f),contentAlignment=Alignment.Center) {
                                        Icon(painterResource(symbol),null,Modifier.offset(x=(-18).dp).size(19.dp))
                                    }
                                }
                            }
                        }
                        Crossfade(targetState=discover,animationSpec=tween(165),label=tr("发现")) { nearby ->
                        Column(Modifier.fillMaxWidth(),verticalArrangement=Arrangement.spacedBy(12.dp)) {
                        if (!nearby) {
                            Column(Modifier.fillMaxWidth(),horizontalAlignment=Alignment.CenterHorizontally,
                                verticalArrangement=Arrangement.spacedBy(10.dp)) {
                                if (!s.isNull("invite")) {
                                    val link = s.getString("invite")
                                    val bitmap = remember(link) {
                                        BarcodeEncoder().encodeBitmap(link,BarcodeFormat.QR_CODE,900,900,mapOf(EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.H)).asImageBitmap()
                                    }
                                    Text(s.optString("name"),modifier=Modifier.padding(top=16.dp),style=theme.headlineSmall,fontWeight=FontWeight.Bold)
                                    Text(tr("等待对方扫码"),style=theme.bodyMedium)
                                    Box(contentAlignment=Alignment.Center) {
                                        Image(bitmap,tr("本机配对二维码，请另一台设备扫描"), Modifier.size(284.dp).clip(RoundedCornerShape(18.dp)),filterQuality = FilterQuality.None)
                                        Box(Modifier.background(Color.White,RoundedCornerShape(8.dp))) { Image(painterResource(R.drawable.rings),null,Modifier.size(36.dp).padding(3.dp)) }
                                    }
                                    TextButton(onClick={ imagePicker.launch("image/*") }) {Caption(R.drawable.ic_photo,tr("从图片识别"))}
                                } else {
                                    CircularProgressIndicator()
                                    Text(tr("正在准备二维码，请检查 Wi-Fi 连接"))
                                }
                                Primary(tr("扫一扫"),symbol=R.drawable.ic_scan) {
                                    scanner.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                                        .setOrientationLocked(false).setBeepEnabled(false).setPrompt(tr("扫描 Portal 二维码")))
                                }
                            }
                        } else {
                            Text(tr("附近的设备"), style = theme.titleMedium)
                            if (s.rows("peers").isEmpty()) {
                                Text(tr("正在查找设备…"))
                                Text(tr("请在另一台设备上打开 Portal，并连接同一 Wi-Fi。"))
                                TextButton(onClick = { startActivity(Intent(android.provider.Settings.ACTION_WIFI_SETTINGS)) }) { Text(tr("检查 Wi-Fi")) }
                            }
                            s.rows("peers").forEach { peer ->
                                ListItem(headlineContent = { Text(peer.getString("name"),style = theme.titleMedium) },
                                    leadingContent = { Surface(shape = RoundedCornerShape(14.dp),color = colors.surfaceContainerLow) {
                                        Text(peer.getString("name").take(1), Modifier.padding(14.dp),color = colors.primary)
                                    } }, modifier = Modifier.clickable(onClickLabel = tr("连接设备")) {
                                        call("connect", "peer" to peer.getString("id"))
                                    })
                                HorizontalDivider()
                            }
                        }
                    }
                    } }
                    "pending" -> {
                        Text(tr("确认两台设备显示相同的四位数字。"))
                        val code = s.optString("code")
                        val digits = code.takeIf { it.length == 4 } ?: "····"
                        val dark = isSystemInDarkTheme()
                        Row(Modifier.fillMaxWidth().padding(vertical=8.dp).clearAndSetSemantics {
                            contentDescription = tr("连接码 ") + digits.toList().joinToString(" ")
                        }, horizontalArrangement=Arrangement.spacedBy(10.dp,Alignment.CenterHorizontally)) {
                            digits.forEachIndexed { index, digit ->
                                val blue = index < 2
                                val bg = if (blue) { if (dark) 0xFF183648 else 0xFFE4F5FC }
                                    else { if (dark) 0xFF432B17 else 0xFFFFF0E0 }
                                val fg = if (blue) { if (dark) 0xFF80CAFF else 0xFF00588E }
                                    else { if (dark) 0xFFFFB869 else 0xFFA34600 }
                                Box(Modifier.width(54.dp).heightIn(min=68.dp).background(Color(bg),RoundedCornerShape(14.dp)),
                                    contentAlignment=Alignment.Center) {
                                    Text(digit.toString(),fontWeight=FontWeight.Bold,fontSize=34.sp,color=Color(fg))
                                }
                            }
                        }
                        if (incoming) Primary(tr("允许连接"),code.length == 4) { call("approve") }
                        else Text(tr("等待对方允许连接"))
                    }
                    "ready" -> {
                        transfer?.let {
                            val progress = (it.optLong("bytes").toFloat()/it.optLong("size").coerceAtLeast(1)).coerceIn(0f,1f)
                            Text(it.optString("name") + " · " + (progress*100).toInt() + "%")
                            LinearProgressIndicator(progress = { progress }, modifier = Modifier.fillMaxWidth())
                        }
                        val history = s.rows("files")
                        if (history.isNotEmpty() || files.isNotEmpty()) {
                            if (files.isEmpty() && offered.isEmpty()) {
                                Primary(tr("添加文件"),symbol=R.drawable.ic_add) { picker.launch(arrayOf("*/*")) }
                            } else {
                                TextButton(onClick={ picker.launch(arrayOf("*/*")) }) { Caption(R.drawable.ic_add,tr("添加文件")) }
                            }
                        }
                        if (history.isNotEmpty()) Text(tr("本次传输"),style=theme.titleMedium)
                        history.forEach { file ->
                            val name = file.getString("name")
                            val time = remember(s.optString("id"),file.getString("id")) {
                                android.text.format.DateFormat.format("HH:mm", System.currentTimeMillis()).toString()
                            }
                            val saved = !file.isNull("saved")
                            val remote = file.optString("source") == "remote"
                            val status = when {
                                saved -> tr("接收 · 已保存")
                                file.optBoolean("failed") -> tr("接收失败")
                                remote -> tr("接收 · 待接收")
                                file.optBoolean("done") -> tr("发送 · 已传完")
                                else -> tr("发送 · 已共享")
                            }
                            FileRow(name,file.optLong("size"),"$status · $time · ") {
                                if (saved) TextButton(onClick={ export(file.getString("saved")) }) { Text(tr("分享")) }
                                else if (remote) TextButton(enabled = !s.optBoolean("downloading"),onClick = { call("download","id" to s.getString("id"),"file" to file.getString("id")) }) { Caption(R.drawable.ic_receive,if (file.optBoolean("failed")) tr("重试") else tr("接收")) }
                            }
                        }
                        if (offered.isNotEmpty()) {
                            Primary(tr("全部接收"), !s.optBoolean("downloading"), R.drawable.ic_receive) {
                                call("downloadAll","id" to s.getString("id"),"files" to JSONArray(offered.map { it.getString("id") }))
                            }
                        }
                        if (files.isNotEmpty()) {
                            Text("${files.size} "+tr("个文件"),style=theme.titleMedium)
                            files.toList().forEach { file ->
                                FileRow(file.name,file.length()) {
                                    TextButton(onClick={files.remove(file);file.delete()}) {Text(tr("移除"))}
                                }
                            }
                            val id = s.getString("id")
                            val batch = files.toList()
                            Primary(tr("发送")+" ${batch.size} "+tr("项给")+" "+s.optString("peer"), imports.isEmpty() && transfer == null) {
                                val before=s.rows("files").map { it.getString("id") }.toSet()
                                if (id==snapshot.optString("id") && batch==files.toList() &&
                                    call("share","id" to id,"paths" to JSONArray(batch.map { it.path }))) {
                                    val ids=snapshot.rows("files").filter { it.optString("source")!="remote" }
                                        .map { it.getString("id") }.filterNot { it in before }
                                    activeFiles.putAll(ids.zip(batch))
                                    files.removeAll(batch.toSet())
                                }
                            }
                        } else if (s.rows("files").isEmpty()) {
                            Column(Modifier.fillMaxWidth().padding(vertical=54.dp),horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.spacedBy(16.dp)) {
                                Box(Modifier.size(148.dp).background(colors.primary.copy(alpha=.05f),CircleShape),contentAlignment=Alignment.Center) {
                                    Box(Modifier.size(110.dp).background(colors.primary.copy(alpha=.09f),CircleShape),contentAlignment=Alignment.Center) {
                                        Icon(painterResource(R.drawable.ic_transfer),null,Modifier.size(48.dp),tint=colors.primary)
                                    }
                                }
                                Text(tr("可以互传文件了"),style=theme.headlineSmall,fontWeight=FontWeight.Bold)
                                Text(tr("对方发来的文件会显示在这里"),style=theme.bodyMedium)
                            }
                            Primary(tr("添加文件"),symbol=R.drawable.ic_add) {picker.launch(arrayOf("*/*"))}
                        }
                    }
                    else -> LinearProgressIndicator()
                }
                if (phase != "idle" && phase != "ready" && !abandoned) TextButton(onClick = { disconnect() }) {
                    Text(if (incoming) tr("拒绝") else if (transfer != null) tr("取消传输并断开") else if (phase == "ready") tr("断开连接") else tr("取消连接"),color = colors.error)
                }
            }
        }
        }
        Surface(Modifier.fillMaxSize()) {
            BoxWithConstraints(Modifier.safeDrawingPadding(), contentAlignment = Alignment.TopCenter) {
                val wide = maxWidth >= 720.dp && LocalDensity.current.fontScale < 1.4f
                LazyColumn(Modifier.widthIn(max = 960.dp).fillMaxWidth(),contentPadding = PaddingValues(22.dp),
                    verticalArrangement = Arrangement.spacedBy(20.dp)) {
                    item { Row(verticalAlignment = Alignment.CenterVertically) {
                        Image(painterResource(R.drawable.mark),"Portal",Modifier.width(136.dp).height(32.dp))
                        Spacer(Modifier.weight(1f))
                        if (phase=="idle") IconButton(onClick={settingsOpen=true}) { Icon(Icons.Default.Settings,tr("设置")) }
                        if (external) TextButton(onClick = { disconnect(); finish() }) { Text(tr("关闭")) }
                        else if (phase == "ready") TextButton(onClick={disconnect()}) {Text(tr("断开"))}
                    } }
                    if (phase != "idle" && phase != "ready") item { Text(title,Modifier.semantics { heading() },style = theme.headlineLarge,fontWeight = FontWeight.Bold) }
                    if (note.isNotEmpty()) item {
                        Text(tr(note),color = colors.error)
                        TextButton(onClick = { note = "" }) { Text(tr("知道了")) }
                    }
                    if (wide && phase == "idle") item {
                        Row(horizontalArrangement = Arrangement.spacedBy(32.dp)) {
                            Box(Modifier.weight(1f)) { selection() }
                            Box(Modifier.weight(1f)) { connection() }
                        }
                    } else if (incoming || files.isEmpty() || phase == "ready") {
                        item { connection() }; item { selection() }
                    } else {
                        item { selection() }; item { connection() }
                    }
                }
            }
        }
    }
}
