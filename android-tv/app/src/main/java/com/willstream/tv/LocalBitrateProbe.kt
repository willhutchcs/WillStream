package com.willstream.tv

import okhttp3.OkHttpClient
import okhttp3.Request
import java.net.URI
import java.net.URL
import java.util.concurrent.TimeUnit
import kotlin.math.roundToLong

data class HlsVariant(
    val bandwidth: Long,
    val avgBandwidth: Long,
    val width: Int,
    val height: Int,
    val url: String
)

data class HlsParseResult(
    val type: String, // "hls-master", "hls-media", "unknown"
    val maxBandwidth: Long = 0L,
    val avgBandwidth: Long = 0L,
    val width: Int = 0,
    val height: Int = 0,
    val variants: List<HlsVariant> = emptyList(),
    val sampleSegmentDuration: Double = 0.0,
    val sampleSegmentUrl: String = ""
)

data class DashParseResult(
    val type: String,
    val maxBandwidth: Long = 0L,
    val width: Int = 0,
    val height: Int = 0
)

data class ManifestProbeResult(
    val ok: Boolean,
    val bitrateBps: Long = 0L,
    val width: Int = 0,
    val height: Int = 0,
    val kind: String = "unknown",
    val estimated: Boolean = false,
    val segmentWrapper: String = "",
    val manifestUrl: String = "",
    val error: String = "",
    val elapsedMs: Long = 0L
)

object LocalBitrateProbe {

    private val STREAM_INF_BW = Regex("""(?:^|,)BANDWIDTH=(\d+)""", RegexOption.IGNORE_CASE)
    private val STREAM_INF_AVG = Regex("""(?:^|,)AVERAGE-BANDWIDTH=(\d+)""", RegexOption.IGNORE_CASE)
    private val STREAM_INF_RES = Regex("""(?:^|,)RESOLUTION=(\d+)x(\d+)""", RegexOption.IGNORE_CASE)
    private val EXTINF_DUR = Regex("""#EXTINF:\s*([0-9.]+)""", RegexOption.IGNORE_CASE)

    private val DASH_REP = Regex("""<Representation\b([^>]*?)>""", RegexOption.IGNORE_CASE)
    private val DASH_AUDIO = Regex("""mimeType=["']audio/""", RegexOption.IGNORE_CASE)
    private val DASH_BW = Regex("""\bbandwidth=["'](\d+)["']""", RegexOption.IGNORE_CASE)
    private val DASH_W = Regex("""\bwidth=["'](\d+)["']""", RegexOption.IGNORE_CASE)
    private val DASH_H = Regex("""\bheight=["'](\d+)["']""", RegexOption.IGNORE_CASE)
    private val RANGE_TOTAL = Regex("""/(\d+)\s*$""")
    private val BARE_HOST = Regex("""^(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)$""", RegexOption.IGNORE_CASE)

    fun resolveUrl(raw: String, baseUrl: String): String {
        val cleaned = LocalSiteScraper.unescapeJsonUrl(raw)
        return try {
            URL(URL(baseUrl), cleaned).toString()
        } catch (_: Exception) {
            cleaned
        }
    }

    fun parseHlsManifest(text: String, baseUrl: String): HlsParseResult {
        val lines = text.split('\n', '\r').map { it.trim() }.filter { it.isNotEmpty() }
        val variants = ArrayList<HlsVariant>()
        var pendingBw = -1L
        var pendingAvg = 0L
        var pendingW = 0
        var pendingH = 0
        var pendingExtinf = 0.0
        var sampleDuration = 0.0
        var sampleUrl = ""

        for (line in lines) {
            if (line.startsWith("#EXT-X-STREAM-INF:", ignoreCase = true)) {
                val attrs = line.substring("#EXT-X-STREAM-INF:".length)
                pendingBw = STREAM_INF_BW.find(attrs)?.groupValues?.get(1)?.toLongOrNull() ?: 0L
                pendingAvg = STREAM_INF_AVG.find(attrs)?.groupValues?.get(1)?.toLongOrNull() ?: 0L
                val resMatch = STREAM_INF_RES.find(attrs)
                pendingW = resMatch?.groupValues?.get(1)?.toIntOrNull() ?: 0
                pendingH = resMatch?.groupValues?.get(2)?.toIntOrNull() ?: 0
                continue
            }
            if (pendingBw >= 0L && !line.startsWith("#")) {
                variants.add(
                    HlsVariant(
                        bandwidth = pendingBw,
                        avgBandwidth = pendingAvg,
                        width = pendingW,
                        height = pendingH,
                        url = resolveUrl(line, baseUrl)
                    )
                )
                pendingBw = -1L
                continue
            }
            if (line.startsWith("#EXTINF:", ignoreCase = true)) {
                pendingExtinf = EXTINF_DUR.find(line)?.groupValues?.get(1)?.toDoubleOrNull() ?: 0.0
                continue
            }
            if (pendingExtinf > 0.0 && !line.startsWith("#")) {
                if (sampleUrl.isEmpty()) {
                    sampleDuration = pendingExtinf
                    sampleUrl = resolveUrl(line, baseUrl)
                }
                pendingExtinf = 0.0
            }
        }

        if (variants.isNotEmpty()) {
            variants.sortWith(compareByDescending<HlsVariant> { it.bandwidth }.thenByDescending { it.width * it.height })
            val top = variants[0]
            return HlsParseResult(
                type = "hls-master",
                maxBandwidth = top.bandwidth,
                avgBandwidth = if (top.avgBandwidth > 0L) top.avgBandwidth else top.bandwidth,
                width = top.width,
                height = top.height,
                variants = variants
            )
        }

        if (sampleUrl.isNotEmpty()) {
            return HlsParseResult(
                type = "hls-media",
                sampleSegmentDuration = sampleDuration,
                sampleSegmentUrl = sampleUrl
            )
        }
        return HlsParseResult("unknown")
    }

    fun parseDashManifest(xmlText: String): DashParseResult {
        var maxBw = 0L
        var bestW = 0
        var bestH = 0
        for (match in DASH_REP.findAll(xmlText)) {
            val attrs = match.groupValues[1]
            if (DASH_AUDIO.containsMatchIn(attrs)) continue
            val bw = DASH_BW.find(attrs)?.groupValues?.get(1)?.toLongOrNull() ?: continue
            val w = DASH_W.find(attrs)?.groupValues?.get(1)?.toIntOrNull() ?: 0
            val h = DASH_H.find(attrs)?.groupValues?.get(1)?.toIntOrNull() ?: 0
            if (bw > maxBw || (bw == maxBw && w * h > bestW * bestH)) {
                maxBw = bw
                bestW = w
                bestH = h
            }
        }
        return if (maxBw > 0L) DashParseResult("dash", maxBw, bestW, bestH) else DashParseResult("unknown")
    }

    fun formatBitrate(bps: Long): String {
        if (bps <= 0L) return "Unknown"
        return if (bps >= 1_000_000L) {
            String.format(java.util.Locale.US, "%.2f Mbps", bps / 1_000_000.0)
        } else {
            "${Math.round(bps / 1000.0)} kbps"
        }
    }

    fun extractWebsiteHost(rawUrl: String, fallback: String = "stream"): String {
        val input = rawUrl.trim()
        if (input.isNotEmpty()) {
            try {
                val host = URI(input).host?.lowercase()?.removePrefix("www.") ?: ""
                if (host.isNotEmpty() && host != "localhost" && host != "127.0.0.1") {
                    return host
                }
            } catch (_: Exception) {
                // Fall through
            }
            BARE_HOST.matchEntire(input)?.let { return it.groupValues[1].lowercase() }
        }
        return fallback
    }

    fun measureManifestBitrate(
        baseClient: OkHttpClient,
        manifestUrl: String,
        referer: String = "",
        origin: String = "",
        userAgent: String = "",
        timeoutMs: Long = 5000L,
        cookie: String = ""
    ): ManifestProbeResult {
        val started = System.currentTimeMillis()
        val client = baseClient.newBuilder()
            .callTimeout(timeoutMs, TimeUnit.MILLISECONDS)
            .build()

        fun buildRequest(url: String, ref: String = referer, orig: String = origin, method: String = "GET", extraHeaders: Map<String, String> = emptyMap()): Request {
            val b = Request.Builder().url(url).header("Accept", "*/*")
            if (userAgent.isNotBlank()) b.header("User-Agent", userAgent)
            if (ref.isNotBlank()) b.header("Referer", ref)
            if (orig.isNotBlank()) b.header("Origin", orig)
            if (cookie.isNotBlank()) b.header("Cookie", cookie)
            for ((k, v) in extraHeaders) b.header(k, v)
            return when (method) {
                "HEAD" -> b.head().build()
                else -> b.get().build()
            }
        }

        return try {
            client.newCall(buildRequest(manifestUrl)).execute().use { res ->
                if (!res.isSuccessful) {
                    return ManifestProbeResult(
                        ok = false,
                        kind = "error",
                        manifestUrl = manifestUrl,
                        error = "HTTP ${res.code}",
                        elapsedMs = System.currentTimeMillis() - started
                    )
                }
                val finalUrl = res.request.url.toString()
                val text = res.body?.string().orEmpty()
                if (text.contains("#EXTM3U")) {
                    val hls = parseHlsManifest(text, finalUrl)
                    if (hls.type == "hls-master") {
                        return ManifestProbeResult(
                            ok = true,
                            bitrateBps = hls.maxBandwidth,
                            width = hls.width,
                            height = hls.height,
                            kind = "hls-master",
                            estimated = false,
                            manifestUrl = finalUrl,
                            elapsedMs = System.currentTimeMillis() - started
                        )
                    }
                    if (hls.type == "hls-media" && hls.sampleSegmentUrl.isNotEmpty() && hls.sampleSegmentDuration > 0.0) {
                        var segmentBytes = 0L
                        var segCt = ""
                        var workingRef = referer
                        var workingOrig = origin

                        val attempts = listOf(
                            Pair(referer, origin),
                            Pair(finalUrl, ""),
                            Pair("", "")
                        )
                        for ((ref, orig) in attempts) {
                            var bytes = 0L
                            try {
                                client.newCall(buildRequest(hls.sampleSegmentUrl, ref, orig, "HEAD")).execute().use { headRes ->
                                    if (headRes.isSuccessful) {
                                        bytes = headRes.header("Content-Length")?.toLongOrNull() ?: 0L
                                        segCt = headRes.header("Content-Type").orEmpty()
                                    }
                                }
                            } catch (_: Exception) {
                            }
                            if (bytes <= 0L) {
                                try {
                                    client.newCall(buildRequest(hls.sampleSegmentUrl, ref, orig, "GET", mapOf("Range" to "bytes=0-0"))).execute().use { rangeRes ->
                                        if (rangeRes.isSuccessful || rangeRes.code == 206) {
                                            segCt = segCt.ifBlank { rangeRes.header("Content-Type").orEmpty() }
                                            val contentRange = rangeRes.header("Content-Range").orEmpty()
                                            val match = RANGE_TOTAL.find(contentRange)
                                            bytes = match?.groupValues?.get(1)?.toLongOrNull()
                                                ?: rangeRes.header("Content-Length")?.toLongOrNull()
                                                ?: rangeRes.body?.bytes()?.size?.toLong()
                                                ?: 0L
                                        }
                                    }
                                } catch (_: Exception) {
                                }
                            }
                            if (bytes > 0L) {
                                segmentBytes = bytes
                                workingRef = ref
                                workingOrig = orig
                                break
                            }
                        }

                        var wrapper = ""
                        if (segmentBytes > 0L && segCt.startsWith("image/", ignoreCase = true)) {
                            try {
                                client.newCall(buildRequest(hls.sampleSegmentUrl, workingRef, workingOrig, "GET", mapOf("Range" to "bytes=0-15"))).execute().use { probeRes ->
                                    if (probeRes.isSuccessful || probeRes.code == 206) {
                                        val bytes = probeRes.body?.bytes()
                                        if (bytes != null && bytes.size >= 4) {
                                            val ascii = String(bytes, Charsets.US_ASCII)
                                            wrapper = when {
                                                ascii.startsWith("GIF8") -> "image-gif"
                                                bytes[0] == 0x89.toByte() && bytes[1] == 0x50.toByte() && bytes[2] == 0x4E.toByte() && bytes[3] == 0x47.toByte() -> "image-png"
                                                ascii.startsWith("RIFF") && bytes.size >= 12 && ascii.substring(8, 12) == "WEBP" -> "image-webp"
                                                bytes[0] == 0xFF.toByte() && bytes[1] == 0xD8.toByte() -> "image-jpeg"
                                                else -> ""
                                            }
                                        }
                                    }
                                }
                            } catch (_: Exception) {
                            }
                        }

                        val estBps = if (segmentBytes > 0L) {
                            ((segmentBytes * 8.0) / hls.sampleSegmentDuration).roundToLong()
                        } else 0L

                        if (wrapper.startsWith("image-")) {
                            return ManifestProbeResult(
                                ok = false,
                                bitrateBps = 0L,
                                kind = "player-error",
                                segmentWrapper = wrapper,
                                manifestUrl = finalUrl,
                                error = "Stream segments use an image encoding ExoPlayer cannot decode.",
                                elapsedMs = System.currentTimeMillis() - started
                            )
                        }

                        return ManifestProbeResult(
                            ok = true,
                            bitrateBps = estBps,
                            kind = "hls-media",
                            estimated = estBps > 0L,
                            segmentWrapper = wrapper,
                            manifestUrl = finalUrl,
                            elapsedMs = System.currentTimeMillis() - started
                        )
                    }
                }

                if (text.contains("<MPD") || finalUrl.lowercase().contains(".mpd")) {
                    val dash = parseDashManifest(text)
                    if (dash.type == "dash") {
                        return ManifestProbeResult(
                            ok = true,
                            bitrateBps = dash.maxBandwidth,
                            width = dash.width,
                            height = dash.height,
                            kind = "dash",
                            estimated = false,
                            manifestUrl = finalUrl,
                            elapsedMs = System.currentTimeMillis() - started
                        )
                    }
                }

                ManifestProbeResult(
                    ok = false,
                    kind = "unknown",
                    manifestUrl = finalUrl,
                    error = "Response was not recognized as an HLS or DASH manifest.",
                    elapsedMs = System.currentTimeMillis() - started
                )
            }
        } catch (e: Exception) {
            ManifestProbeResult(
                ok = false,
                kind = "error",
                manifestUrl = manifestUrl,
                error = e.message ?: "Network error",
                elapsedMs = System.currentTimeMillis() - started
            )
        }
    }
}
