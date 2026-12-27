package expo.modules.soristreaming

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.pm.PackageInfo
import android.content.res.Configuration
import android.os.Build
import android.os.PowerManager
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import org.json.JSONObject
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.util.UUID
import java.util.concurrent.Executors

class SoriStreamingModule : Module() {
  private var server: ServerSocket? = null
  private var root: File? = null
  private var prefix = ""
  private var address: String? = null
  private val connections = mutableSetOf<Socket>()
  private val workers = Executors.newFixedThreadPool(8)
  private var networkManager: ConnectivityManager? = null
  private var networkCallback: ConnectivityManager.NetworkCallback? = null
  private val diagnostics = SoriDiagnostics
  private var monitorContext: Context? = null
  private var audioManager: AudioManager? = null
  private val audioCallback = object : AudioDeviceCallback() {
    override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) {
      diagnostics.record("system", "audio_devices_added", fields = mapOf("types" to addedDevices.filter { it.isSink }.map { it.type }))
    }
    override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) {
      diagnostics.record("system", "audio_devices_removed", fields = mapOf("types" to removedDevices.filter { it.isSink }.map { it.type }))
    }
  }
  private val memoryCallbacks = object : ComponentCallbacks2 {
    override fun onConfigurationChanged(newConfig: Configuration) = Unit
    override fun onLowMemory() { diagnostics.record("system", "memory_warning", "warn") }
    override fun onTrimMemory(level: Int) {
      diagnostics.record("system", "memory_trim", fields = mapOf("level" to level))
    }
  }

  private fun stopSystemMonitors() {
    monitorContext?.unregisterComponentCallbacks(memoryCallbacks)
    monitorContext = null
    audioManager?.unregisterAudioDeviceCallback(audioCallback)
    audioManager = null
    stopNetworkMonitor()
  }

  private fun startSystemMonitors(context: Context) {
    context.applicationContext.registerComponentCallbacks(memoryCallbacks)
    monitorContext = context.applicationContext
    val manager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    runCatching {
      manager?.registerAudioDeviceCallback(audioCallback, null)
      audioManager = manager
    }
    startNetworkMonitor()
  }

  private fun stopNetworkMonitor() {
    networkCallback?.let { callback -> runCatching { networkManager?.unregisterNetworkCallback(callback) } }
    networkCallback = null
    networkManager = null
  }

  private fun startNetworkMonitor() {
    val manager = appContext.reactContext?.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
    val callback = object : ConnectivityManager.NetworkCallback() {
      override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
        diagnostics.record("system", "network_changed", fields = mapOf(
          "connected" to capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED),
          "wifi" to capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI),
          "cellular" to capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR),
          "metered" to !capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
        ))
      }
      override fun onLost(network: Network) {
        diagnostics.record("system", "network_lost", level = "warn")
      }
    }
    runCatching {
      manager.registerDefaultNetworkCallback(callback)
      networkManager = manager
      networkCallback = callback
    }
  }

  private fun installedPackage() = runCatching {
    appContext.reactContext?.let { it.packageManager.getPackageInfo(it.packageName, 0) }
  }.getOrNull()

  private fun PackageInfo.buildCode() =
    if (Build.VERSION.SDK_INT >= 28) longVersionCode else versionCode.toLong()

  override fun definition() = ModuleDefinition {
    Name("SoriStreaming")

    Function("diagnosticsBuildVersion") { installedPackage()?.buildCode()?.toString() }

    AsyncFunction("configureDiagnostics") { directory: String, sessionId: String, enabled: Boolean ->
      val context = appContext.reactContext
      val version = installedPackage()
      val requested = File(URI(directory))
      val journalRoot = context?.noBackupFilesDir?.let { File(it, "sori-diagnostics") }
      val versionDirectory = requested.name.takeIf { it.startsWith("version-") }
        ?: "version-${version?.buildCode() ?: "unknown"}"
      val journalDirectory = journalRoot?.let { File(it, versionDirectory) } ?: requested
      diagnostics.configure(journalDirectory, sessionId, enabled)
      runCatching {
        journalRoot?.listFiles()?.forEach { entry ->
          if (entry.isDirectory && entry.name.startsWith("version-") && entry != journalDirectory) {
            entry.deleteRecursively()
          } else if (entry.isFile && entry.name.startsWith("journal-") && entry.extension == "jsonl") {
            entry.delete()
          }
        }
      }
      val power = context?.getSystemService(Context.POWER_SERVICE) as? PowerManager
      diagnostics.record("system", "device_context", fields = mapOf(
        "model" to Build.MODEL, "manufacturer" to Build.MANUFACTURER,
        "osVersion" to Build.VERSION.RELEASE, "sdkVersion" to Build.VERSION.SDK_INT,
        "lowPowerMode" to power?.isPowerSaveMode, "appVersion" to version?.versionName,
        "buildVersion" to version?.buildCode()
      ))
      synchronized(this@SoriStreamingModule) {
        stopSystemMonitors()
        if (enabled && context != null) startSystemMonitors(context)
      }
    }

    Function("recordDiagnostics") { component: String, event: String, level: String, json: String ->
      runCatching {
        val value = JSONObject(json)
        val fields = value.keys().asSequence().associateWith { value.get(it) }
        diagnostics.record(component, event, level, fields)
      }
      Unit
    }

    AsyncFunction("diagnosticsSummary") { diagnostics.summary() }
    AsyncFunction("exportDiagnostics") { uri: String -> diagnostics.export(File(URI(uri))) }
    AsyncFunction("clearDiagnostics") { diagnostics.clear() }

    OnActivityEntersBackground { diagnostics.record("system", "native_background") }
    OnActivityEntersForeground { diagnostics.record("system", "native_foreground") }

    AsyncFunction("start") { directory: String ->
      synchronized(this@SoriStreamingModule) {
        address?.takeIf { server?.isClosed == false } ?: run {
          root = File(URI(directory)).canonicalFile
          prefix = UUID.randomUUID().toString()
          val listener = ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"))
          server = listener
          diagnostics.record("hls", "server_ready")
          workers.execute {
            while (!listener.isClosed) {
              try {
                val socket = listener.accept()
                val accepted = synchronized(this@SoriStreamingModule) {
                  if (server !== listener) false else connections.add(socket)
                }
                if (!accepted) {
                  socket.close()
                  continue
                }
                workers.execute {
                  try {
                    socket.use { handle(it) }
                  } finally {
                    synchronized(this@SoriStreamingModule) { connections.remove(socket) }
                  }
                }
              } catch (_: Exception) {
                if (!listener.isClosed) diagnostics.record("hls", "server_failed", "error")
                break
              }
            }
            synchronized(this@SoriStreamingModule) {
              if (server === listener) {
                closeServer()
              }
            }
          }
          "http://127.0.0.1:${listener.localPort}/$prefix".also { address = it }
        }
      }
    }

    AsyncFunction("reset") {
      synchronized(this@SoriStreamingModule) {
        diagnostics.record("hls", "server_reset")
        closeServer()
      }
    }

    AsyncFunction("publishPlaylist") { relativePath: String, text: String ->
      val file = fileFor(relativePath)
      val temp = File(file.parentFile, "${file.name}.${UUID.randomUUID()}.tmp")
      try {
        temp.writeText(text)
        android.system.Os.rename(temp.absolutePath, file.absolutePath)
        diagnostics.record("hls", "manifest_written", fields = mapOf("source" to file.parentFile?.name, "manifest" to file.name, "bytes" to file.length()))
      } catch (error: Exception) {
        diagnostics.record("hls", "manifest_write_error", "error")
        throw error
      } finally { temp.delete() }
    }

    OnDestroy {
      synchronized(this@SoriStreamingModule) { stopSystemMonitors(); closeServer() }
      workers.shutdownNow()
    }
  }

  private fun closeServer() {
    runCatching { server?.close() }
    server = null
    address = null
    connections.forEach { runCatching { it.close() } }
    connections.clear()
  }

  private fun fileFor(path: String): File {
    val directory = checkNotNull(root)
    require(path.split('/').all {
      it != "." && it != ".." && it.matches(Regex("[A-Za-z0-9_.-]+"))
    })
    val file = File(directory, path).canonicalFile
    require(file.path.startsWith(directory.path + File.separator))
    return file
  }

  private fun handle(socket: Socket) {
    try {
      socket.soTimeout = 15000
      val input = socket.getInputStream()
      val buffer = java.io.ByteArrayOutputStream()
      while (buffer.size() < 16384) {
        val b = input.read()
        if (b < 0) return
        buffer.write(b)
        if (b == 10 && buffer.toString("UTF-8").endsWith("\r\n\r\n")) break
      }
      val lines = buffer.toString("UTF-8").split("\r\n")
      val request = lines.first().split(' ')
      if (request.size < 2 || request[0] !in listOf("GET", "HEAD")) {
        respond(socket, 405, "Method Not Allowed"); return
      }
      val head = request[0] == "HEAD"
      val route = "/$prefix/"
      val path = request[1].substringBefore('?')
      if (!path.startsWith(route)) { respond(socket, 404, "Not Found"); return }
      val file = fileFor(path.removePrefix(route))
      diagnostics.record("hls", "request", fields = mapOf(
        "requestId" to System.identityHashCode(socket).toString(), "source" to file.parentFile?.name,
        "file" to file.name, "head" to head, "range" to lines.any { it.startsWith("range: bytes=", ignoreCase = true) }
      ))
      val type = when (file.extension) {
        "m3u8" -> "application/vnd.apple.mpegurl"
        "mp4" -> "audio/mp4"
        "m4s" -> "video/iso.segment"
        else -> { respond(socket, 404, "Not Found"); return }
      }
      if (!file.isFile) { respond(socket, 404, "Not Found"); return }
      val bytes = file.readBytes()
      val range = lines.firstOrNull { it.startsWith("range: bytes=", ignoreCase = true) }
      if (range == null) {
        respond(socket, 200, "OK", type, bytes, head)
      } else {
        val values = range.substringAfter('=').split('-')
        val last = bytes.size - 1
        val start = if (values.size == 2 && values[0].isEmpty()) {
          (values[1].toIntOrNull()?.takeIf { it > 0 }?.let { (bytes.size - it).coerceAtLeast(0) }) ?: -1
        } else values.firstOrNull()?.toIntOrNull() ?: -1
        val end = if (values.size == 2 && values[0].isNotEmpty() && values[1].isNotEmpty())
          values[1].toIntOrNull()?.coerceAtMost(last) ?: -1 else last
        if (start < 0 || start > end || end > last || values.size != 2) {
          respond(socket, 416, "Range Not Satisfiable", extra = "Content-Range: bytes */${bytes.size}\r\n")
        } else {
          respond(socket, 206, "Partial Content", type, bytes.copyOfRange(start, end + 1), head,
            "Content-Range: bytes $start-$end/${bytes.size}\r\n")
        }
      }
    } catch (_: Exception) {
      diagnostics.record("hls", "connection_error", "warn", mapOf("requestId" to System.identityHashCode(socket).toString()))
      try { respond(socket, 404, "Not Found") } catch (_: Exception) { }
    }
  }

  private fun respond(
    socket: Socket, code: Int, reason: String, type: String = "text/plain",
    data: ByteArray = ByteArray(0), head: Boolean = false, extra: String = ""
  ) {
    diagnostics.record("hls", "response", if (code >= 400) "warn" else "info", mapOf(
      "requestId" to System.identityHashCode(socket).toString(), "status" to code, "bytes" to data.size, "head" to head
    ))
    val output = socket.getOutputStream()
    output.write(("HTTP/1.1 $code $reason\r\nContent-Type: $type\r\nContent-Length: ${data.size}\r\n" +
      "Accept-Ranges: bytes\r\nCache-Control: no-store\r\nConnection: close\r\n$extra\r\n").toByteArray())
    if (!head) output.write(data)
    output.flush()
  }
}
