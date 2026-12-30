package com.willstream.tv

import okhttp3.Dns
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.dnsoverhttps.DnsOverHttps
import org.json.JSONArray
import org.json.JSONObject
import java.net.InetAddress
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

data class StreamResolution(
    val candidates: ArrayList<StreamCandidate>,
    val error: String? = null,
    val diagnosticsJson: String = "",
)

class ApiClient(private val prefs: Prefs) {
    private val bootstrapHttp: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(10, TimeUnit.SECONDS)
        .build()

    private val cloudflareDoh: DnsOverHttps by lazy {
        DnsOverHttps.Builder()
            .client(bootstrapHttp)
            .url("https://cloudflare-dns.com/dns-query".toHttpUrl())
            .bootstrapDnsHosts(
                InetAddress.getByName("1.1.1.1"),
                InetAddress.getByName("1.0.0.1"),
            )
            .build()
    }

    private val smartDns = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            val lower = hostname.lowercase()
            val isLocalOrIp = !lower.contains('.') ||
                lower == "localhost" ||
                lower.endsWith(".local") ||
                lower.endsWith(".lan") ||
                lower.endsWith(".home") ||
                lower.all { it.isDigit() || it == '.' || it == ':' }
            if (!prefs.cloudflareDohEnabled || isLocalOrIp || lower == "cloudflare-dns.com") {
                return Dns.SYSTEM.lookup(hostname)
            }
            return try {
                cloudflareDoh.lookup(hostname)
            } catch (_: Exception) {
                Dns.SYSTEM.lookup(hostname)
            }
        }
    }

    val http: OkHttpClient = OkHttpClient.Builder()
        .dns(smartDns)
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val shortHttp: OkHttpClient = http.newBuilder()
        .readTimeout(10, TimeUnit.SECONDS)
        .build()

    private fun baseUrl(): String = prefs.serverUrl.trim().trimEnd('/')

    private fun Request.Builder.withAuth(): Request.Builder {
        val tok = prefs.token
        if (tok.isNotEmpty()) {
            header("Authorization", "Bearer $tok")
        }
        return this
    }

    fun assetUrl(path: String): String {
        val base = baseUrl()
        val sep = if (path.contains("?")) "&" else "?"
        val tok = prefs.token
        return if (tok.isNotEmpty()) {
            "$base$path${sep}token=${URLEncoder.encode(tok, "UTF-8")}"
        } else {
            "$base$path"
        }
    }

    fun health(overrideUrl: String? = null, overrideToken: String? = null): ServerHealth {
        val targetBase = (overrideUrl ?: baseUrl()).trim().trimEnd('/')
        val tok = (overrideToken ?: prefs.token).trim()
        val start = System.currentTimeMillis()
        val reqBuilder = Request.Builder().url("$targetBase/api/tv/health").get()
        if (tok.isNotEmpty()) reqBuilder.header("Authorization", "Bearer $tok")

        return try {
            shortHttp.newCall(reqBuilder.build()).execute().use { res ->
                val elapsed = System.currentTimeMillis() - start
                val body = res.body?.string().orEmpty()
                if (!res.isSuccessful) {
                    val err = try { JSONObject(body).optString("error", "HTTP ${res.code}") } catch (_: Exception) { "HTTP ${res.code}" }
                    return ServerHealth(false, "", false, false, 0, elapsed, err)
                }
                val json = JSONObject(body)
                ServerHealth(
                    ok = json.optBoolean("ok", false),
                    mode = json.optString("mode", "unknown"),
                    hasWillblock = json.optBoolean("hasWillblock", false),
                    hasBrowserExtractor = json.optBoolean("hasBrowserExtractor", false),
                    sourcesCount = json.optInt("sourcesCount", 0),
                    latencyMs = elapsed,
                    loadingSpinnerPicturesEnabled = json.optBoolean("loadingSpinnerPicturesEnabled", true)
                )
            }
        } catch (e: Exception) {
            ServerHealth(false, "", false, false, 0, System.currentTimeMillis() - start, e.message ?: "Connection failed")
        }
    }

    fun fetchScoreboard(league: String, forceRefresh: Boolean = false): Pair<List<GameInfo>, String?> {
        val refreshFlag = if (forceRefresh) "&refresh=1" else ""
        val req = Request.Builder()
            .url("${baseUrl()}/api/tv/scoreboard?league=$league$refreshFlag")
            .get()
            .withAuth()
            .build()

        return try {
            shortHttp.newCall(req).execute().use { res ->
                val body = res.body?.string().orEmpty()
                if (!res.isSuccessful) {
                    return Pair(emptyList(), "Server returned HTTP ${res.code}")
                }
                val json = JSONObject(body)
                val arr: JSONArray = json.optJSONArray("games") ?: JSONArray()
                val games = ArrayList<GameInfo>(arr.length())
                for (i in 0 until arr.length()) {
                    val g = arr.optJSONObject(i) ?: continue
                    games.add(GameInfo.fromJson(g, league))
                }
                Pair(games, null)
            }
        } catch (e: Exception) {
            Pair(emptyList(), e.message ?: "Unable to reach home server")
        }
    }

    fun fetchLoadingIcons(): List<String> {
        val req = Request.Builder()
            .url("${baseUrl()}/api/tv/assets/loading-icons")
            .get()
            .withAuth()
            .build()

        return try {
            shortHttp.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return emptyList()
                val arr = JSONObject(res.body?.string().orEmpty()).optJSONArray("icons") ?: return emptyList()
                val list = ArrayList<String>(arr.length())
                for (i in 0 until arr.length()) {
                    val u = arr.optString(i)
                    if (u.isNotBlank()) list.add(u)
                }
                list
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun resolveGame(game: GameInfo, maxResults: Int = 5): StreamResolution {
        val payload = JSONObject().apply {
            put("keywords", game.searchKeywords())
            if (!game.eventOnly) {
                put("matchGroups", JSONArray(listOf(game.awayTeam, game.homeTeam).map { team ->
                    JSONArray(listOf(team.name, team.city, team.tricode).filter { it.isNotBlank() })
                }))
            }
            put("league", game.league)
            put("gameId", game.gameId)
            put("maxResults", maxResults)
        }
        val req = Request.Builder()
            .url("${baseUrl()}/api/tv/resolve")
            .post(payload.toString().toRequestBody(JSON_MEDIA))
            .withAuth()
            .build()

        return try {
            http.newCall(req).execute().use { res ->
                val body = res.body?.string().orEmpty()
                val json = if (body.isNotBlank()) JSONObject(body) else JSONObject()
                val diagnostics = json.optJSONObject("diagnostics")?.toString(2).orEmpty()
                if (!res.isSuccessful || !json.optBoolean("ok", false)) {
                    return StreamResolution(
                        ArrayList(),
                        json.optString("error", "No playable stream found (HTTP ${res.code})"),
                        diagnostics,
                    )
                }
                val candidates = StreamCandidate.listFromJson(json.optJSONArray("candidates"))
                if (candidates.isEmpty()) {
                    StreamResolution(ArrayList(), "Home server returned no HLS/DASH candidates", diagnostics)
                } else {
                    StreamResolution(candidates, null, diagnostics)
                }
            }
        } catch (e: Exception) {
            val message = e.message ?: "Stream resolution failed"
            val diagnostics = JSONObject()
                .put("schemaVersion", 1)
                .put("platform", "android-tv")
                .put("stage", "tv-resolve-request")
                .put("outcome", "request-failed")
                .put("game", game.shortMatchup())
                .put("error", message)
                .toString(2)
            StreamResolution(ArrayList(), message, diagnostics)
        }
    }

    fun reportStreamDiagnostic(reportJson: String): Boolean {
        val report = try { JSONObject(reportJson) } catch (_: Exception) {
            JSONObject().put("message", reportJson.take(12_000))
        }
        val payload = JSONObject().put("report", report)
        val req = Request.Builder()
            .url("${baseUrl()}/api/tv/diagnostics")
            .post(payload.toString().toRequestBody(JSON_MEDIA))
            .withAuth()
            .build()
        return try {
            shortHttp.newCall(req).execute().use { it.isSuccessful }
        } catch (_: Exception) {
            false
        }
    }

    fun deleteProxySession(sessionId: String) {
        if (sessionId.isBlank()) return
        val req = Request.Builder()
            .url("${baseUrl()}/api/tv/sessions/${URLEncoder.encode(sessionId, "UTF-8")}")
            .delete()
            .withAuth()
            .build()
        try {
            shortHttp.newCall(req).execute().close()
        } catch (_: Exception) {
            // Best-effort cleanup
        }
    }

    fun classifyFrame(jpegBytes: ByteArray): WillblockPrediction {
        val req = Request.Builder()
            .url("${baseUrl()}/api/tv/willblock/classify")
            .post(jpegBytes.toRequestBody(JPEG_MEDIA))
            .withAuth()
            .build()
        return try {
            shortHttp.newCall(req).execute().use { res ->
                val body = res.body?.string().orEmpty()
                val json = if (body.isNotBlank()) JSONObject(body) else JSONObject()
                if (!res.isSuccessful || !json.optBoolean("ok", false)) {
                    return WillblockPrediction(false, false, "game", 0.0, 1.0, json.optString("error", "HTTP ${res.code}"))
                }
                WillblockPrediction(
                    ok = true,
                    isAd = json.optBoolean("isAd", false),
                    label = json.optString("label", "game"),
                    adConfidence = json.optDouble("adConfidence", 0.0),
                    gameConfidence = json.optDouble("gameConfidence", 1.0)
                )
            }
        } catch (e: Exception) {
            WillblockPrediction(false, false, "game", 0.0, 1.0, e.message ?: "Classify failed")
        }
    }

    fun reportMistake(jpegBytes: ByteArray, predictedLabel: String, slotLabel: String): Pair<Boolean, String> {
        val params = "predictedLabel=${URLEncoder.encode(predictedLabel, "UTF-8")}&slotLabel=${URLEncoder.encode(slotLabel, "UTF-8")}"
        val req = Request.Builder()
            .url("${baseUrl()}/api/tv/willblock/mistake?$params")
            .post(jpegBytes.toRequestBody(JPEG_MEDIA))
            .withAuth()
            .build()
        return try {
            shortHttp.newCall(req).execute().use { res ->
                val json = JSONObject(res.body?.string().orEmpty().ifBlank { "{}" })
                if (res.isSuccessful && json.optBoolean("ok", false)) {
                    Pair(true, "Saved as ${json.optString("correctedLabel", "corrected").uppercase()}")
                } else {
                    Pair(false, json.optString("error", "Failed to save mistake"))
                }
            }
        } catch (e: Exception) {
            Pair(false, e.message ?: "Failed to report mistake")
        }
    }

    companion object {
        private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()
        private val JPEG_MEDIA = "image/jpeg".toMediaType()
    }
}
