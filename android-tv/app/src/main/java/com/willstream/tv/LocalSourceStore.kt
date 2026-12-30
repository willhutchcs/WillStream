package com.willstream.tv

import android.content.Context
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.net.URI
import java.util.concurrent.TimeUnit
import kotlin.math.ln
import kotlin.math.min
import kotlin.math.pow

data class SourceSite(
    val id: String,
    val name: String,
    val url: String,
    val enabled: Boolean = true,
    val automatic: Boolean = false
)

class LocalSourceStore(private val context: Context, private val http: OkHttpClient) {

    private val sp = context.getSharedPreferences("willstream_tv_sources", Context.MODE_PRIVATE)
    @Volatile
    var failureRevision: Int = 0
        private set

    private val historyMap = HashMap<String, HostStats>()

    private data class HostStats(
        var at: Long = System.currentTimeMillis(),
        var success: Double = 0.0,
        var failure: Double = 0.0,
        var playedMs: Double = 0.0,
        var bufferedMs: Double = 0.0,
        var latencyMs: Double = 0.0
    )

    init {
        loadHistory()
    }

    fun hostKey(rawUrl: String): String {
        return try {
            URI(rawUrl).host?.lowercase()?.removePrefix("www.") ?: ""
        } catch (_: Exception) {
            ""
        }
    }

    fun parseSourcesText(raw: String): List<SourceSite> {
        val out = ArrayList<SourceSite>()
        val seen = HashSet<String>()
        for (rawLine in raw.split('\n', '\r')) {
            var line = rawLine.trim()
            if (line.isEmpty() || line.startsWith("#")) continue
            var enabled = true
            if (line.startsWith("[disabled]", ignoreCase = true)) {
                enabled = false
                line = line.substring("[disabled]".length).trim()
            }
            val pipeIdx = line.indexOf('|')
            val label: String
            val rawUrl: String
            if (pipeIdx > 0) {
                label = line.substring(0, pipeIdx).trim()
                rawUrl = line.substring(pipeIdx + 1).trim()
            } else {
                label = ""
                rawUrl = line
            }
            val normalized = normalizeUrl(rawUrl) ?: continue
            if (!seen.add(normalized)) continue
            val host = hostKey(normalized).ifBlank { normalized }
            out.add(
                SourceSite(
                    id = "manual-${normalized.hashCode().toUInt()}",
                    name = label.ifBlank { host },
                    url = normalized,
                    enabled = enabled,
                    automatic = false
                )
            )
        }
        return out
    }

    private fun normalizeUrl(raw: String): String? {
        val s = raw.trim()
        if (s.isEmpty()) return null
        val withScheme = if (s.startsWith("http://", true) || s.startsWith("https://", true)) s else "https://$s"
        return try {
            val u = URI(withScheme)
            if (u.host.isNullOrBlank()) null else u.toString()
        } catch (_: Exception) {
            null
        }
    }

    fun getManualSources(prefs: Prefs): List<SourceSite> {
        return parseSourcesText(prefs.customSourcesText)
    }

    fun getAllEnabledSources(prefs: Prefs, allowCatalogFetch: Boolean = true): List<SourceSite> {
        val manual = getManualSources(prefs)
        val merged = ArrayList(manual)
        if (prefs.autoCatalogEnabled) {
            if (allowCatalogFetch) refreshCatalogIfNeeded()
            val catalog = loadCachedCatalog()
            val manualHosts = manual.mapNotNull { hostKey(it.url).takeIf(String::isNotBlank) }.toHashSet()
            for (item in catalog) {
                val h = hostKey(item.url)
                if (h.isNotEmpty() && !manualHosts.contains(h)) {
                    merged.add(item)
                }
            }
        }
        return merged.filter { it.enabled }
    }

    fun clearCatalogCache() {
        sp.edit().remove(KEY_CATALOG_JSON).remove(KEY_CATALOG_AT).apply()
    }

    private fun loadCachedCatalog(): List<SourceSite> {
        val raw = sp.getString(KEY_CATALOG_JSON, "").orEmpty()
        if (raw.isBlank()) return emptyList()
        return try {
            val arr = org.json.JSONArray(raw)
            val list = ArrayList<SourceSite>(arr.length())
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val url = obj.optString("url", "")
                val name = obj.optString("name", "")
                if (url.isNotBlank()) {
                    list.add(
                        SourceSite(
                            id = "auto-${url.hashCode().toUInt()}",
                            name = name.ifBlank { hostKey(url) },
                            url = url,
                            enabled = true,
                            automatic = true
                        )
                    )
                }
            }
            list
        } catch (_: Exception) {
            emptyList()
        }
    }

    @Synchronized
    fun refreshCatalogIfNeeded(force: Boolean = false) {
        val updatedAt = sp.getLong(KEY_CATALOG_AT, 0L)
        if (!force && System.currentTimeMillis() - updatedAt < 6L * 3600_000L && sp.contains(KEY_CATALOG_JSON)) {
            return
        }
        try {
            val client = http.newBuilder().callTimeout(12, TimeUnit.SECONDS).build()
            val req = Request.Builder()
                .url(CATALOG_URL)
                .header("User-Agent", "Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36")
                .get()
                .build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return
                val html = res.body?.string().orEmpty()
                val parsed = parseSportsCatalog(html)
                if (parsed.isNotEmpty()) {
                    val arr = org.json.JSONArray()
                    for (site in parsed) {
                        arr.put(JSONObject().put("name", site.name).put("url", site.url))
                    }
                    sp.edit()
                        .putString(KEY_CATALOG_JSON, arr.toString())
                        .putLong(KEY_CATALOG_AT, System.currentTimeMillis())
                        .apply()
                }
            }
        } catch (_: Exception) {
            // Keep cached catalog on transient failure
        }
    }

    private fun parseSportsCatalog(html: String): List<SourceSite> {
        val heading = Regex("""<h([2-6])\b[^>]*\bid=["']live-sports["'][^>]*>[\s\S]*?</h\1>""", RegexOption.IGNORE_CASE).find(html)
            ?: return emptyList()
        val rest = html.substring(heading.range.last + 1)
        val section = Regex("""<h[1-3]\b""", RegexOption.IGNORE_CASE).split(rest, 2)[0]
        val rowRegex = Regex("""<li\b[^>]*>([\s\S]*?)</li>""", RegexOption.IGNORE_CASE)
        val anchorRegex = Regex("""<a\b[^>]*\bhref=["'](https?://[^"']+)["'][^>]*>([\s\S]*?)</a>""", RegexOption.IGNORE_CASE)
        val tagRegex = Regex("""<[^>]+>""")
        val skipHost = Regex("""(?:reddit\.com|redd\.it|youtube\.com|fmhy\.net)$""", RegexOption.IGNORE_CASE)

        val seen = HashSet<String>()
        val out = ArrayList<SourceSite>()
        for (row in rowRegex.findAll(section)) {
            val first = anchorRegex.find(row.groupValues[1]) ?: continue
            val url = LocalSiteScraper.decodeHtmlEntities(first.groupValues[1]).trim()
            val name = LocalSiteScraper.decodeHtmlEntities(tagRegex.replace(first.groupValues[2], "")).trim()
            val host = hostKey(url)
            if (name.isBlank() || host.isBlank() || seen.contains(host) || skipHost.containsMatchIn(host)) continue
            seen.add(host)
            out.add(SourceSite("auto-${url.hashCode().toUInt()}", name, url, enabled = true, automatic = true))
        }
        return out
    }

    @Synchronized
    fun record(
        url: String,
        success: Double = 0.0,
        failure: Double = 0.0,
        playedMs: Double = 0.0,
        bufferedMs: Double = 0.0,
        latencyMs: Double = 0.0
    ) {
        val key = hostKey(url)
        if (key.isBlank()) return
        val now = System.currentTimeMillis()
        val old = historyMap[key] ?: HostStats(at = now)
        val decay = 0.5.pow(((now - old.at).coerceAtLeast(0L)) / (7.0 * 86_400_000.0))
        val updated = HostStats(
            at = now,
            success = old.success * decay + success.coerceIn(0.0, 60_000.0),
            failure = old.failure * decay + failure.coerceIn(0.0, 60_000.0),
            playedMs = old.playedMs * decay + playedMs.coerceIn(0.0, 60_000.0),
            bufferedMs = old.bufferedMs * decay + bufferedMs.coerceIn(0.0, 60_000.0),
            latencyMs = if (latencyMs > 0.0) {
                val clamped = min(latencyMs, 60_000.0)
                if (old.latencyMs > 0.0) old.latencyMs * 0.8 + clamped * 0.2 else clamped
            } else old.latencyMs
        )
        historyMap[key] = updated
        if (failure > 0.0) failureRevision += 1
        saveHistory()
    }

    @Synchronized
    fun stability(url: String): Double {
        val row = historyMap[hostKey(url)] ?: return 0.75
        val now = System.currentTimeMillis()
        val decay = 0.5.pow(((now - row.at).coerceAtLeast(0L)) / (7.0 * 86_400_000.0))
        val succ = row.success * decay
        val fail = row.failure * decay
        val played = row.playedMs * decay
        val buffered = row.bufferedMs * decay
        return ((3.0 + succ) / (4.0 + succ + fail)) * ((30_000.0 + played) / (30_000.0 + played + buffered))
    }

    @Synchronized
    fun sourceScore(url: String): Double {
        val latency = historyMap[hostKey(url)]?.latencyMs?.takeIf { it > 0.0 } ?: 3000.0
        return stability(url) * 0.9 + (1.0 / (1.0 + latency / 3000.0)) * 0.1
    }

    fun candidateScore(url: String, bitrateBps: Long, ok: Boolean): Double {
        if (!ok) return -1.0
        val quality = min(1.0, (ln(1.0 + bitrateBps.coerceAtLeast(0L) / 1_000_000.0) / ln(2.0)) / 3.0)
        return stability(url) * 0.75 + quality * 0.25
    }

    private fun loadHistory() {
        val raw = sp.getString(KEY_HISTORY_JSON, "").orEmpty()
        if (raw.isBlank()) return
        try {
            val root = JSONObject(raw)
            for (k in root.keys()) {
                val o = root.optJSONObject(k) ?: continue
                historyMap[k] = HostStats(
                    at = o.optLong("at", System.currentTimeMillis()),
                    success = o.optDouble("success", 0.0),
                    failure = o.optDouble("failure", 0.0),
                    playedMs = o.optDouble("playedMs", 0.0),
                    bufferedMs = o.optDouble("bufferedMs", 0.0),
                    latencyMs = o.optDouble("latencyMs", 0.0)
                )
            }
        } catch (_: Exception) {
        }
    }

    private fun saveHistory() {
        try {
            val root = JSONObject()
            for ((k, v) in historyMap) {
                root.put(
                    k,
                    JSONObject()
                        .put("at", v.at)
                        .put("success", v.success)
                        .put("failure", v.failure)
                        .put("playedMs", v.playedMs)
                        .put("bufferedMs", v.bufferedMs)
                        .put("latencyMs", v.latencyMs)
                )
            }
            sp.edit().putString(KEY_HISTORY_JSON, root.toString()).apply()
        } catch (_: Exception) {
        }
    }

    companion object {
        const val CATALOG_URL = "https://fmhy.net/video"
        const val DEFAULT_SOURCES_TEXT = "https://ppv.st/\nhttps://tim-streams.com/\nAura Sports | https://aurasports.live/"
        private const val KEY_CATALOG_JSON = "auto_catalog_json"
        private const val KEY_CATALOG_AT = "auto_catalog_at"
        private const val KEY_HISTORY_JSON = "stream_history_json"
    }
}
