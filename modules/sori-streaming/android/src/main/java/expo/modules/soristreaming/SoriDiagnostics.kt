package expo.modules.soristreaming

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.Semaphore
import java.util.concurrent.atomic.AtomicInteger

/** Process-wide native journal shared by the streaming module and the audio engine. */
object SoriDiagnostics {
  private val queue = Executors.newSingleThreadExecutor()
  private val slots = Semaphore(1024)
  private val dropped = AtomicInteger(0)
  private const val CHUNK_LIMIT = 256 * 1024L
  private const val TOTAL_LIMIT = 12 * 1024 * 1024L
  private const val RETENTION_MS = 7 * 24 * 60 * 60 * 1000L
  private var directory: File? = null
  private var current: File? = null
  private var currentSize = 0L
  private var currentDay = 0L
  private var sessionId = ""
  private var sequence = 0L
  private var enabled = false
  @Volatile var isEnabled = false
    private set

  fun configure(directory: File, sessionId: String, enabled: Boolean) {
    isEnabled = false
    queue.submit {
      this.enabled = false
      check(directory.isDirectory || directory.mkdirs())
      this.directory = directory
      if (this.sessionId != sessionId) {
        this.sessionId = sessionId
        sequence = 0
        current = null
        currentSize = 0
      }
      prune(0)
      this.enabled = enabled
    }.get()
    isEnabled = enabled
  }

  fun record(component: String, event: String, level: String = "info", fields: Map<String, Any?> = emptyMap()) {
    if (!isEnabled) return
    if (!slots.tryAcquire()) { dropped.incrementAndGet(); return }
    val timestamp = System.currentTimeMillis()
    queue.execute {
      try {
        if (!enabled) return@execute
        val value = JSONObject(mapOf(
          "timestampMs" to timestamp, "sessionId" to sessionId, "sequence" to ++sequence,
          "component" to component, "event" to event, "level" to level, "fields" to JSONObject(fields),
          "droppedBefore" to dropped.getAndSet(0)
        ))
        val bytes = (value.toString() + "\n").toByteArray(Charsets.UTF_8)
        if (bytes.size < 16 * 1024) append(bytes, timestamp)
      } catch (_: Exception) {
        // Diagnostic failures must not interrupt audio.
      } finally {
        slots.release()
      }
    }
  }

  private fun journalFiles(): List<File> = directory?.listFiles()
    ?.filter { it.isFile && it.name.startsWith("journal-") && it.extension == "jsonl" }
    ?.sortedBy { it.name }.orEmpty()

  private fun prune(reserve: Long): Boolean {
    val cutoff = System.currentTimeMillis() - RETENTION_MS
    val files = journalFiles().filterNot {
      if (it.lastModified() >= cutoff) false
      else {
        if (it == current) { current = null; currentSize = 0 }
        it.delete()
      }
    }
    var total = files.sumOf { it.length() }
    for (file in files) {
      if (total + reserve <= TOTAL_LIMIT) break
      if (file == current) continue
      val size = file.length()
      if (file.delete()) total -= size
    }
    return total + reserve <= TOTAL_LIMIT
  }

  private fun append(bytes: ByteArray, timestamp: Long) {
    val root = directory ?: return
    val day = timestamp / 86_400_000
    if (current == null || currentSize + bytes.size > CHUNK_LIMIT || currentDay != day) {
      current = null
      if (!prune(CHUNK_LIMIT)) return
      current = File(root, "journal-${timestamp}-${UUID.randomUUID()}.jsonl")
      currentSize = 0
      currentDay = day
    }
    try {
      current?.appendBytes(bytes)
      currentSize += bytes.size
    } catch (_: Exception) {
      current = null
    }
  }

  private fun events(): List<JSONObject> {
    val cutoff = System.currentTimeMillis() - RETENTION_MS
    return journalFiles().flatMap { file ->
      runCatching {
        file.useLines { lines ->
          lines.mapNotNull { runCatching { JSONObject(it) }.getOrNull() }
            .filter { it.optLong("timestampMs") >= cutoff }.toList()
        }
      }.getOrDefault(emptyList())
    }.sortedWith(compareBy({ it.optLong("timestampMs") }, { it.optLong("sequence") }))
  }

  fun summary(): Map<String, Any> = queue.submit<Map<String, Any>> {
    prune(0)
    val records = events()
    val errors = records.filter { it.optString("level") in listOf("warn", "error") }
    mapOf(
      "eventCount" to records.size, "errorCount" to errors.size,
      "bytes" to journalFiles().sumOf { it.length() },
      "recentErrors" to errors.takeLast(5).asReversed().map { it.toString() },
      "deviceModel" to (records.lastOrNull { it.optString("event") == "device_context" }
        ?.optJSONObject("fields")?.optString("model") ?: "")
    )
  }.get()

  fun export(file: File) {
    queue.submit {
      prune(0)
      val report = JSONObject(mapOf(
        "schemaVersion" to 1, "generatedAtMs" to System.currentTimeMillis(),
        "retentionDays" to 7, "maxBytes" to TOTAL_LIMIT, "events" to JSONArray(events())
      ))
      file.writeText(report.toString())
    }.get()
  }

  fun clear() {
    queue.submit {
      current = null
      currentSize = 0
      for (file in journalFiles()) check(file.delete())
    }.get()
  }
}
