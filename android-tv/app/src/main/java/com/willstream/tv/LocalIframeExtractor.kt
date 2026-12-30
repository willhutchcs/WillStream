package com.willstream.tv

import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import java.net.URI
import java.net.URL
import java.util.concurrent.TimeUnit

data class ExtractedIframe(
    val url: String,
    val hostname: String,
    val title: String,
    val score: Int
)

data class PageExtractResult(
    val sourceUrl: String,
    val candidates: List<ExtractedIframe> = emptyList(),
    val playerLinks: List<ExtractedIframe> = emptyList(),
    val directPlayer: Boolean = false,
    val detectedGate: String? = null,
    val error: String = "",
    val httpStatus: Int = 0,
    val htmlLength: Int = 0,
    val rawIframeUrls: List<String> = emptyList(),
    val filteredReasons: List<String> = emptyList(),
    val htmlPreview: String = ""
)

object LocalIframeExtractor {

    private const val DIAG_TAG = "WillStreamDiag"

    private val NON_STREAM_HOSTS = setOf(
        "google.com", "www.google.com", "recaptcha.net", "hcaptcha.com",
        "challenges.cloudflare.com", "platform.twitter.com", "connect.facebook.net",
        "www.facebook.com", "disqus.com", "www.googletagmanager.com", "bantertalks.com"
    )

    private val GATE_PATTERNS = listOf(
        Regex("""challenges\.cloudflare\.com/turnstile""", RegexOption.IGNORE_CASE),
        Regex("""cf-turnstile""", RegexOption.IGNORE_CASE),
        Regex("""g-recaptcha""", RegexOption.IGNORE_CASE),
        Regex("""h-captcha""", RegexOption.IGNORE_CASE),
        Regex("""verify you are human""", RegexOption.IGNORE_CASE)
    )

    private val DIRECT_PLAYER_MARKERS = Regex(
        """(<video\b|<source\b[^>]+(m3u8|mp4|mpd)|hls\.min\.js|hls\.js|videojs|jwplayer|clappr|plyr|shaka-player|dash\.all)""",
        RegexOption.IGNORE_CASE
    )
    private val IFRAME_TAG = Regex("""<iframe\b([^>]*)>""", RegexOption.IGNORE_CASE)
    private val ANCHOR_TAG = Regex("""<a\b([^>]*)>""", RegexOption.IGNORE_CASE)
    private val PLAYER_LINK_CLASS = Regex("""(^|\s)(?:stream-link|watch-link|player-link)(\s|$)""", RegexOption.IGNORE_CASE)
    private val POSITIVE_URL = Regex("""(embed|player|stream|live|watch|video|channel|tv|cast|hls|m3u8)""", RegexOption.IGNORE_CASE)
    private val POSITIVE_META = Regex("""(embed|player|stream|video|frame|live)""", RegexOption.IGNORE_CASE)
    private val NEGATIVE_TEXT = Regex("""(chat|comment|discord|twitter|facebook|widget|banner|donate)""", RegexOption.IGNORE_CASE)
    private val NOISE_TEXT = Regex("""(?:^|[./-])chat(?:[./-]|$)|(?:^|/)ads?\.html(?:[?#\s]|$)|(?:^|[./-])widget(?:[./-]|$)""", RegexOption.IGNORE_CASE)
    private val SCRIPT_EMBED_URL = Regex("""["']((?:https?:\\?/\\?/|//)[^"'\s<>\\]*(?:\\/|/)(?:embed|player|live|stream|cast|watch|channel)[^"'\s<>]*)["']""", RegexOption.IGNORE_CASE)
    private val STATIC_ASSET_URL = Regex("""\.(?:js|css|png|jpe?g|gif|webp|svg|woff2?|ttf|ico)(?:[?#]|$)""", RegexOption.IGNORE_CASE)

    fun detectAntiBotGate(html: String): String? {
        if (html.isEmpty()) return null
        for (p in GATE_PATTERNS) {
            if (p.containsMatchIn(html)) return "Page appears protected by CAPTCHA or anti-bot challenge."
        }
        return null
    }

    fun resolveIframeUrl(rawSrc: String, baseUrl: String): String? {
        val cleaned = LocalSiteScraper.unescapeJsonUrl(rawSrc)
        if (cleaned.isEmpty() || cleaned == "about:blank" ||
            cleaned.startsWith("javascript:", true) || cleaned.startsWith("data:", true)
        ) return null
        return try {
            val resolved = URL(URL(baseUrl), cleaned).toString()
            val scheme = URI(resolved).scheme
            if (scheme == "http" || scheme == "https") resolved else null
        } catch (_: Exception) {
            null
        }
    }

    private fun scoreCandidate(url: String, title: String, id: String, cls: String, allow: String, allowFs: Boolean, widthStr: String, heightStr: String): Int {
        var score = 0
        val urlLower = url.lowercase()
        val metaLower = "$title $id $cls".lowercase()
        if (POSITIVE_URL.containsMatchIn(urlLower)) score += 40
        if (POSITIVE_META.containsMatchIn(metaLower)) score += 20
        if (allow.contains("autoplay", true) || allow.contains("fullscreen", true) || allow.contains("encrypted-media", true)) score += 15
        if (allowFs) score += 15
        if (NEGATIVE_TEXT.containsMatchIn("$urlLower $metaLower")) score -= 35
        val w = widthStr.toIntOrNull()
        val h = heightStr.toIntOrNull()
        if (w != null && h != null) {
            if (w <= 10 || h <= 10) score -= 80 else if (w >= 300 && h >= 180) score += 15
        }
        return score
    }

    private data class RawIframeDesc(
        val rawSrc: String,
        val title: String = "",
        val allow: String = "",
        val allowFullscreen: Boolean = false,
        val width: String = "",
        val height: String = "",
        val id: String = "",
        val className: String = ""
    )

    private fun rankItemsWithDebug(
        rawItems: List<RawIframeDesc>,
        baseUrl: String,
        filteredReasons: MutableList<String>? = null
    ): List<ExtractedIframe> {
        val seen = HashSet<String>()
        val out = ArrayList<ExtractedIframe>()
        for (raw in rawItems) {
            val resolved = resolveIframeUrl(raw.rawSrc, baseUrl)
            if (resolved == null) {
                filteredReasons?.add("${raw.rawSrc.take(80)} [bad-url]")
                continue
            }
            if (!seen.add(resolved)) continue
            val host = try { URI(resolved).host?.lowercase().orEmpty() } catch (_: Exception) { "" }
            if (host.isEmpty()) {
                filteredReasons?.add("$resolved [empty-host]")
                continue
            }
            if (NON_STREAM_HOSTS.any { LocalAdBlocker.matchesDomain(host, it) }) {
                filteredReasons?.add("$resolved [non-stream-host:$host]")
                continue
            }
            val text = "$resolved ${raw.title} ${raw.id} ${raw.className}"
            if (NOISE_TEXT.containsMatchIn(text)) {
                filteredReasons?.add("$resolved [noise-text]")
                continue
            }
            if (LocalAdBlocker.isBlocked(resolved)) {
                filteredReasons?.add("$resolved [ad-blocked:$host]")
                continue
            }
            val score = scoreCandidate(resolved, raw.title, raw.id, raw.className, raw.allow, raw.allowFullscreen, raw.width, raw.height)
            out.add(ExtractedIframe(resolved, host, raw.title.ifBlank { host }, score))
        }
        return out.sortedByDescending { it.score }
    }

    fun extractFromHtml(html: String, baseUrl: String): PageExtractResult {
        val gate = detectAntiBotGate(html)
        val hasDirect = DIRECT_PLAYER_MARKERS.containsMatchIn(html)
        val rawItems = ArrayList<RawIframeDesc>()

        for (m in IFRAME_TAG.findAll(html)) {
            val attrs = LocalSiteScraper.parseAttributes(m.groupValues[1])
            val src = listOf("src", "data-src", "data-lazy-src", "data-url", "data-embed", "data-iframe")
                .firstNotNullOfOrNull { attrs[it]?.takeIf(String::isNotBlank) } ?: continue
            rawItems.add(
                RawIframeDesc(
                    rawSrc = src,
                    title = attrs["title"].orEmpty(),
                    allow = attrs["allow"].orEmpty(),
                    allowFullscreen = attrs.containsKey("allowfullscreen"),
                    width = attrs["width"].orEmpty(),
                    height = attrs["height"].orEmpty(),
                    id = attrs["id"].orEmpty(),
                    className = attrs["class"].orEmpty()
                )
            )
        }

        for (varName in listOf("INITIAL_SOURCES", "BACKUP_SOURCES")) {
            val re = Regex("""\b(?:const|let|var)\s+$varName\s*=\s*(\[[^;]*\])\s*;""")
            val arrMatch = re.find(html) ?: continue
            if (varName == "BACKUP_SOURCES") {
                val tsMatch = Regex("""\b(?:const|let|var)\s+MATCH_TS\s*=\s*(\d+)""").find(html)
                val ts = tsMatch?.groupValues?.get(1)?.toLongOrNull()
                if (ts != null && System.currentTimeMillis() < ts * 1000L - 120_000L) continue
            }
            try {
                val arr = JSONArray(arrMatch.groupValues[1])
                for (i in 0 until minOf(20, arr.length())) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val u = obj.optString("url", "")
                    if (u.isNotBlank()) {
                        rawItems.add(RawIframeDesc(u, obj.optString("name", obj.optString("quality", varName))))
                    }
                }
            } catch (_: Exception) {
            }
        }

        if (rawItems.isEmpty()) {
            val seenScriptUrls = HashSet<String>()
            for (m in SCRIPT_EMBED_URL.findAll(html)) {
                val u = LocalSiteScraper.unescapeJsonUrl(m.groupValues[1])
                if (STATIC_ASSET_URL.containsMatchIn(u)) continue
                if (!seenScriptUrls.add(u)) continue
                rawItems.add(RawIframeDesc(u, "script-embed"))
                if (seenScriptUrls.size >= 15) break
            }
        }

        val playerLinks = ArrayList<RawIframeDesc>()
        for (m in ANCHOR_TAG.findAll(html)) {
            val attrs = LocalSiteScraper.parseAttributes(m.groupValues[1])
            val cls = attrs["class"].orEmpty()
            if (!PLAYER_LINK_CLASS.containsMatchIn(cls)) continue
            val href = attrs["href"].orEmpty()
            if (href.isNotBlank()) {
                playerLinks.add(RawIframeDesc(href, attrs["title"].orEmpty().ifBlank { attrs["aria-label"].orEmpty() }, className = cls))
            }
        }

        val filteredReasons = ArrayList<String>()
        val candidates = rankItemsWithDebug(rawItems, baseUrl, filteredReasons)
        val rankedPlayerLinks = rankItemsWithDebug(playerLinks, baseUrl, filteredReasons).take(12)
        val rawIframeUrls = rawItems.map { it.rawSrc.take(140) }.take(12)

        return PageExtractResult(
            sourceUrl = baseUrl,
            candidates = candidates,
            playerLinks = rankedPlayerLinks,
            directPlayer = hasDirect,
            detectedGate = gate,
            htmlLength = html.length,
            rawIframeUrls = rawIframeUrls,
            filteredReasons = filteredReasons.take(12),
            htmlPreview = if (candidates.isEmpty() && rankedPlayerLinks.isEmpty() && !hasDirect) LocalSiteScraper.compactPreview(html, 400) else ""
        )
    }

    fun fetchAndExtract(http: OkHttpClient, pageUrl: String, referer: String = "", timeoutMs: Long = 5000L): PageExtractResult {
        val initialHost = try { URI(pageUrl).host?.lowercase().orEmpty() } catch (_: Exception) { "" }
        val client = http.newBuilder()
            .followRedirects(false)
            .followSslRedirects(false)
            .callTimeout(timeoutMs, TimeUnit.MILLISECONDS)
            .build()

        return try {
            var currentUrl = pageUrl
            var html = ""
            var status = 0
            for (hop in 0..5) {
                if (LocalAdBlocker.isBlocked(currentUrl)) {
                    Log.w(DIAG_TAG, "extractIframes blocked ad URL $currentUrl")
                    return PageExtractResult(currentUrl, error = "Blocked ad URL")
                }
                val b = Request.Builder()
                    .url(currentUrl)
                    .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36")
                    .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                    .header("Accept-Language", "en-US,en;q=0.9")
                if (referer.isNotBlank()) b.header("Referer", referer)
                client.newCall(b.get().build()).execute().use { res ->
                    status = res.code
                    if (status in 300..399) {
                        val loc = res.header("Location").orEmpty()
                        if (loc.isBlank()) {
                            html = res.body?.string().orEmpty()
                            return@use
                        }
                        val nextUrl = URL(URL(currentUrl), loc).toString()
                        val nextHost = URI(nextUrl).host?.lowercase().orEmpty()
                        if (LocalAdBlocker.isBlocked(nextUrl) || !LocalAdBlocker.isSameSiteFamily(nextHost, initialHost)) {
                            Log.w(DIAG_TAG, "extractIframes blocked redirect $currentUrl -> $nextHost")
                            return PageExtractResult(currentUrl, error = "Blocked redirect to $nextHost", httpStatus = status)
                        }
                        currentUrl = nextUrl
                    } else {
                        html = res.body?.string().orEmpty()
                    }
                }
                if (status !in 300..399) break
            }
            val parsed = extractFromHtml(html, currentUrl).copy(httpStatus = status)
            Log.i(
                DIAG_TAG,
                "extractIframes $currentUrl: HTTP=$status htmlLen=${html.length} rawIframes=${parsed.rawIframeUrls.size} cands=${parsed.candidates.size} pLinks=${parsed.playerLinks.size} direct=${parsed.directPlayer} gate=${parsed.detectedGate}"
            )
            if (parsed.detectedGate != null) return parsed.copy(candidates = emptyList())
            if (status !in 200..299 && parsed.candidates.isEmpty()) {
                return parsed.copy(error = "HTTP $status")
            }
            parsed
        } catch (e: Exception) {
            Log.w(DIAG_TAG, "extractIframes $pageUrl exception: ${e.message}")
            PageExtractResult(pageUrl, error = e.message ?: "Extract failed")
        }
    }
}
