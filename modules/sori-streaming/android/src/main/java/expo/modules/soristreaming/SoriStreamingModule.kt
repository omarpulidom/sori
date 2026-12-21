package expo.modules.soristreaming

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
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

  override fun definition() = ModuleDefinition {
    Name("SoriStreaming")

    AsyncFunction("start") { directory: String ->
      synchronized(this@SoriStreamingModule) {
        address?.takeIf { server?.isClosed == false } ?: run {
          root = File(URI(directory)).canonicalFile
          prefix = UUID.randomUUID().toString()
          val listener = ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"))
          server = listener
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
              } catch (_: Exception) { break }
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
        closeServer()
      }
    }

    AsyncFunction("publishPlaylist") { relativePath: String, text: String ->
      val file = fileFor(relativePath)
      val temp = File(file.parentFile, "${file.name}.${UUID.randomUUID()}.tmp")
      try {
        temp.writeText(text)
        android.system.Os.rename(temp.absolutePath, file.absolutePath)
      } finally { temp.delete() }
    }

    OnDestroy {
      synchronized(this@SoriStreamingModule) { closeServer() }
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
      try { respond(socket, 404, "Not Found") } catch (_: Exception) { }
    }
  }

  private fun respond(
    socket: Socket, code: Int, reason: String, type: String = "text/plain",
    data: ByteArray = ByteArray(0), head: Boolean = false, extra: String = ""
  ) {
    val output = socket.getOutputStream()
    output.write(("HTTP/1.1 $code $reason\r\nContent-Type: $type\r\nContent-Length: ${data.size}\r\n" +
      "Accept-Ranges: bytes\r\nCache-Control: no-store\r\nConnection: close\r\n$extra\r\n").toByteArray())
    if (!head) output.write(data)
    output.flush()
  }
}
