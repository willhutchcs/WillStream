package com.willstream.tv

import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

data class RawLink(
    val href: String,
    val text: String = "",
    val containerText: String = "",
    val title: String = ""
)

data class MatchedPage(
    val url: String,
    val title: String,
    val matchedKeywords: List<String>,
    val score: Int,
    val sourceUrl: String,
    val siteName: String = "",
    val embedUrl: String = ""
)

data class LinkExtractSummary(
    val matches: List<MatchedPage>,
    val detectedGate: String? = null,
    val rawAnchorsCount: Int = 0,
    val safeAnchorsCount: Int = 0,
    val rejectedSamples: List<String> = emptyList(),
    val unmatchedSamples: List<String> = emptyList()
)

data class SiteScrapeResult(
    val siteUrl: String,
    val matches: List<MatchedPage> = emptyList(),
    val detectedGate: String? = null,
    val blockedRedirect: String? = null,
    val dynamicShell: Boolean = false,
    val jsonCatalogEndpoint: String = "",
    val error: String = "",
    val httpStatus: Int = 0,
    val htmlLength: Int = 0,
    val fromCache: Boolean = false,
    val rawAnchorsCount: Int = 0,
    val safeAnchorsCount: Int = 0,
    val rejectedSamples: List<String> = emptyList(),
    val unmatchedSamples: List<String> = emptyList(),
    val htmlPreview: String = ""
)

object LocalSiteScraper {

    private const val DIAG_TAG = "WillStreamDiag"

    private val NON_STREAM_LINK_HOSTS = setOf(
        "google.com", "www.google.com", "facebook.com", "www.facebook.com",
        "twitter.com", "x.com", "instagram.com", "t.me", "discord.gg",
        "discord.com", "youtube.com", "youtu.be"
    )

    private val UTILITY_PATH_REGEX = Regex("""/(login|signin|signup|register|privacy|terms|tos|dmca|contact|about|faq|cookie|advertise)(/|$|\?)""", RegexOption.IGNORE_CASE)
    private val DYNAMIC_SHELL_REGEX = Regex("""<script[^>]+type=["']module["']|__NUXT_DATA__|__NEXT_DATA__|<div[^>]+id=["'](?:root|app|__next)["']""", RegexOption.IGNORE_CASE)
    private val SF_FETCH_STREAMS = Regex("""(?:sfFetch|fetch)\s*\(\s*['"]/streams['"]\s*\)""", RegexOption.IGNORE_CASE)
    private val API_BASE_REGEX = Regex("""\bapiBase\s*:\s*["'](https?://[^"']+/api)["']""", RegexOption.IGNORE_CASE)
    private val DIV_ATTR_LINK_REGEX = Regex("""<div\b([^>]*\b(?:href|data-href|data-url)\s*=[^>]*)>([\s\S]{0,600}?)</div>""", RegexOption.IGNORE_CASE)
    private val DATA_LINK_ELEM_REGEX = Regex("""<(button|li|tr|article|section|span)\b([^>]*\b(?:data-href|data-url)\s*=[^>]*)>([\s\S]{0,600}?)</\1>""", RegexOption.IGNORE_CASE)
    private val BLOCK_CONTAINER_REGEX = Regex("""<(tr|li|article|section|div)\b[^>]*>([\s\S]{1,1200}?)</\1>""", RegexOption.IGNORE_CASE)
    private val ANCHOR_UNBOUNDED_REGEX = Regex("""<a\b([^>]*)>([\s\S]*?)</a>""", RegexOption.IGNORE_CASE)
    private val ANCHOR_REGEX = Regex("""<a\b([^>]*)>([\s\S]{0,2500}?)</a>""", RegexOption.IGNORE_CASE)
    private val ATTR_REGEX = Regex("""([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?""")
    private val TAG_STRIP_REGEX = Regex("""<[^>]+>""")
    private val WS_COLLAPSE_REGEX = Regex("""\s+""")

    private data class CachedListing(val url: String, val html: String, val at: Long)
    private val listingCache = ConcurrentHashMap<String, CachedListing>()

    fun decodeHtmlEntities(input: String): String {
        if (!input.contains('&')) return input
        return input
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&apos;", "'")
            .replace("&nbsp;", " ")
    }

    fun parseAttributes(rawAttrs: String): Map<String, String> {
        val map = HashMap<String, String>()
        for (m in ATTR_REGEX.findAll(rawAttrs)) {
            val k = m.groupValues[1].lowercase()
            val v = m.groupValues[2].ifEmpty { m.groupValues[3] }.ifEmpty { m.groupValues[4] }
            map[k] = decodeHtmlEntities(v)
        }
        return map
    }

    fun parseKeywords(raw: String): List<String> =
        raw.split('\r', '\n', ',', ';')
            .map { it.trim().lowercase() }
            .filter { it.isNotEmpty() }

    fun stripHtmlText(fragment: String): String =
        decodeHtmlEntities(TAG_STRIP_REGEX.replace(fragment, " "))
            .replace(WS_COLLAPSE_REGEX, " ")
            .trim()

    fun scoreKeywordMatch(text: String, url: String, keywords: List<String>): Pair<List<String>, Int> {
        val hayText = text.lowercase()
        val hayUrl = url.lowercase()
        val combined = "$hayText $hayUrl"
        val matched = ArrayList<String>()
        var score = 0
        for (phrase in keywords) {
            val words = phrase.split(WS_COLLAPSE_REGEX).filter { it.isNotEmpty() }
            if (words.isEmpty() || !words.all { combined.contains(it) }) continue
            matched.add(phrase)
            score += 25
            if (hayText.contains(phrase)) score += 20
            val slugDash = phrase.replace(" ", "-")
            val slugFlat = phrase.replace(" ", "")
            if (hayUrl.contains(slugDash) || hayUrl.contains(slugFlat)) score += 15
        }
        return Pair(matched, score)
    }

    fun unescapeJsonUrl(raw: String): String =
        decodeHtmlEntities(raw)
            .trim()
            .replace("\\/", "/")
            .replace("\\u002F", "/")
            .replace("\\u002f", "/")
            .replace("\\u0026", "&")
            .replace("\\u003d", "=")
            .replace("\\u003D", "=")

    fun compactPreview(html: String, maxLen: Int = 450): String {
        if (html.isBlank()) return ""
        return html.replace(WS_COLLAPSE_REGEX, " ").trim().take(maxLen)
    }

    private fun resolveSafeCandidateHrefWithReason(rawHref: String, baseUrl: String): Pair<String?, String> {
        val cleaned = unescapeJsonUrl(rawHref)
        if (cleaned.isEmpty() || cleaned.startsWith("#") ||
            cleaned.startsWith("javascript:", true) || cleaned.startsWith("mailto:", true) ||
            cleaned.startsWith("tel:", true) || cleaned.startsWith("data:", true)
        ) return Pair(null, "hash-or-script")

        val resolved = try {
            URL(URL(baseUrl), cleaned).toString()
        } catch (_: Exception) {
            return Pair(null, "malformed-url")
        }
        val uri = try {
            URI(resolved)
        } catch (_: Exception) {
            return Pair(null, "invalid-uri")
        }
        if (uri.scheme != "http" && uri.scheme != "https") return Pair(null, "non-http-scheme")
        val host = uri.host?.lowercase() ?: return Pair(null, "missing-host")
        if (NON_STREAM_LINK_HOSTS.any { LocalAdBlocker.matchesDomain(host, it) }) return Pair(null, "non-stream-host:$host")
        if (UTILITY_PATH_REGEX.containsMatchIn(uri.path.orEmpty())) return Pair(null, "utility-path")
        if (LocalAdBlocker.isBlocked(resolved)) return Pair(null, "ad-blocked:$host")
        return Pair(resolved, "ok")
    }

    fun resolveSafeCandidateHref(rawHref: String, baseUrl: String): String? =
        resolveSafeCandidateHrefWithReason(rawHref, baseUrl).first

    fun rankMatchedLinksDetailed(rawLinks: List<RawLink>, baseUrl: String, keywords: List<String>, siteName: String = ""): LinkExtractSummary {
        if (keywords.isEmpty()) return LinkExtractSummary(emptyList())
        val byUrl = LinkedHashMap<String, MatchedPage>()
        val seenSafeUrls = HashSet<String>()
        val rejectedSamples = ArrayList<String>()
        val seenRejected = HashSet<String>()
        val unmatchedSamples = ArrayList<String>()
        val seenUnmatched = HashSet<String>()

        for (item in rawLinks) {
            val (resolved, reason) = resolveSafeCandidateHrefWithReason(item.href, baseUrl)
            if (resolved == null) {
                val sample = "${item.href.take(90)} [$reason]"
                if (rejectedSamples.size < 8 && seenRejected.add(sample)) rejectedSamples.add(sample)
                continue
            }
            if (resolved == baseUrl) {
                val sample = "$resolved [same-as-base]"
                if (rejectedSamples.size < 8 && seenRejected.add(sample)) rejectedSamples.add(sample)
                continue
            }
            seenSafeUrls.add(resolved)
            val linkText = stripHtmlText(item.text)
            val containerText = stripHtmlText(item.containerText)
            val attrTitle = stripHtmlText(item.title)
            val bounded = if (containerText.length <= 320) containerText else ""
            val searchable = listOf(linkText, attrTitle, bounded).filter { it.isNotEmpty() }.joinToString(" ")
            val (matched, baseScore) = scoreKeywordMatch(searchable, resolved, keywords)
            if (matched.isEmpty()) {
                if (unmatchedSamples.size < 12 && seenUnmatched.add(resolved)) {
                    val textSnippet = searchable.ifBlank { "(no-text)" }.take(80)
                    unmatchedSamples.add("$resolved | $textSnippet")
                }
                continue
            }
            var totalScore = baseScore + matched.size * 30
            if (Regex("""(stream|watch|live|vs|match|game|nba|nfl|nhl|mlb|ufc|f1)""", RegexOption.IGNORE_CASE).containsMatchIn("$searchable $resolved")) {
                totalScore += 10
            }
            val title = linkText.ifBlank { attrTitle }.ifBlank { bounded.take(90) }.ifBlank { resolved }
            val prev = byUrl[resolved]
            if (prev == null || totalScore > prev.score) {
                byUrl[resolved] = MatchedPage(resolved, title, matched, totalScore, baseUrl, siteName)
            }
        }
        return LinkExtractSummary(
            matches = byUrl.values.sortedByDescending { it.score },
            rawAnchorsCount = rawLinks.size,
            safeAnchorsCount = seenSafeUrls.size,
            rejectedSamples = rejectedSamples,
            unmatchedSamples = unmatchedSamples
        )
    }

    fun rankMatchedLinks(rawLinks: List<RawLink>, baseUrl: String, keywords: List<String>, siteName: String = ""): List<MatchedPage> =
        rankMatchedLinksDetailed(rawLinks, baseUrl, keywords, siteName).matches

    fun extractMatchingLinksDetailed(html: String, baseUrl: String, keywords: List<String>, siteName: String = ""): LinkExtractSummary {
        val gate = LocalIframeExtractor.detectAntiBotGate(html)
        val rawLinks = ArrayList<RawLink>()
        for (m in DIV_ATTR_LINK_REGEX.findAll(html)) {
            val attrs = parseAttributes(m.groupValues[1])
            val href = attrs["href"].orEmpty().ifBlank { attrs["data-href"].orEmpty() }.ifBlank { attrs["data-url"].orEmpty() }
            if (href.isBlank()) continue
            rawLinks.add(RawLink(href, m.groupValues[2], "", attrs["title"].orEmpty().ifBlank { attrs["aria-label"].orEmpty() }))
        }
        for (m in DATA_LINK_ELEM_REGEX.findAll(html)) {
            val attrs = parseAttributes(m.groupValues[2])
            val href = attrs["data-href"].orEmpty().ifBlank { attrs["data-url"].orEmpty() }
            if (href.isBlank()) continue
            rawLinks.add(RawLink(href, m.groupValues[3], "", attrs["title"].orEmpty().ifBlank { attrs["aria-label"].orEmpty() }))
        }
        for (block in BLOCK_CONTAINER_REGEX.findAll(html)) {
            val inner = block.groupValues[2]
            if (!inner.contains("<a", ignoreCase = true)) continue
            for (a in ANCHOR_UNBOUNDED_REGEX.findAll(inner)) {
                val attrs = parseAttributes(a.groupValues[1])
                val href = attrs["href"].orEmpty().ifBlank { attrs["data-href"].orEmpty() }.ifBlank { attrs["data-url"].orEmpty() }
                if (href.isBlank()) continue
                rawLinks.add(RawLink(href, a.groupValues[2], inner, attrs["title"].orEmpty().ifBlank { attrs["aria-label"].orEmpty() }))
            }
        }
        for (a in ANCHOR_REGEX.findAll(html)) {
            val attrs = parseAttributes(a.groupValues[1])
            val href = attrs["href"].orEmpty().ifBlank { attrs["data-href"].orEmpty() }.ifBlank { attrs["data-url"].orEmpty() }
            if (href.isBlank()) continue
            rawLinks.add(RawLink(href, a.groupValues[2], "", attrs["title"].orEmpty().ifBlank { attrs["aria-label"].orEmpty() }))
        }
        val ranked = rankMatchedLinksDetailed(rawLinks, baseUrl, keywords, siteName)
        return ranked.copy(detectedGate = gate)
    }

    fun extractMatchingLinksFromHtml(html: String, baseUrl: String, keywords: List<String>, siteName: String = ""): Pair<List<MatchedPage>, String?> {
        val summary = extractMatchingLinksDetailed(html, baseUrl, keywords, siteName)
        return Pair(summary.matches, summary.detectedGate)
    }

    private fun jsonCatalogEndpoint(html: String, siteUrl: String): String {
        if (SF_FETCH_STREAMS.containsMatchIn(html)) {
            return try { URL(URL(siteUrl), "/streams").toString() } catch (_: Exception) { "" }
        }
        val m = API_BASE_REGEX.find(html)
        if (m != null) {
            return try {
                val ep = "${m.groupValues[1]}/streams"
                val epHost = URI(ep).host?.lowercase().orEmpty()
                val siteHost = URI(siteUrl).host?.lowercase().orEmpty()
                if (LocalAdBlocker.isSameSiteFamily(epHost, siteHost)) ep else ""
            } catch (_: Exception) {
                ""
            }
        }
        return ""
    }

    fun isSports4u(url: String): Boolean =
        try { URI(url).host?.lowercase() == "sports4u.st" } catch (_: Exception) { false }

    fun searchSports4u(http: OkHttpClient, siteUrl: String, keywords: List<String>, siteName: String): List<MatchedPage> {
        val query = keywords.firstOrNull { it.contains(' ') } ?: keywords.firstOrNull() ?: return emptyList()
        val searchUrl = URL(URL(siteUrl), "/api/search?q=${URLEncoder.encode(query, "UTF-8")}").toString()
        val client = http.newBuilder().callTimeout(4000, TimeUnit.MILLISECONDS).build()
        val req = Request.Builder().url(searchUrl).header("Accept", "application/json").get().build()
        client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) return emptyList()
            val data = JSONObject(res.body?.string().orEmpty())
            val events = data.optJSONObject("data")?.optJSONArray("events") ?: return emptyList()
            val out = ArrayList<MatchedPage>()
            for (i in 0 until events.length()) {
                val ev = events.optJSONObject(i) ?: continue
                val slug = ev.optString("slug", "")
                if (!Regex("^[a-z0-9-]+$").matches(slug)) continue
                val state = ev.optJSONObject("status")?.optString("state", "")
                if (state == "finished") continue
                val pageUrl = URL(URL(siteUrl), "/play/$slug").toString()
                val name = ev.optString("name", slug)
                val (matched, score) = scoreKeywordMatch(name, pageUrl, keywords)
                if (score > 0) {
                    val embedUrl = URL(URL(siteUrl), "/api/embed/event/$slug").toString()
                    out.add(MatchedPage(pageUrl, name, matched, score, siteUrl, siteName, embedUrl))
                }
            }
            return out.sortedByDescending { it.score }
        }
    }

    fun searchJsonStreamCatalog(http: OkHttpClient, siteUrl: String, endpoint: String, keywords: List<String>, siteName: String): List<MatchedPage> {
        val client = http.newBuilder().callTimeout(4000, TimeUnit.MILLISECONDS).build()
        var lastCode = 0
        var body = ""
        for (attempt in 0 until 3) {
            val req = Request.Builder().url(endpoint).header("Accept", "application/json").get().build()
            client.newCall(req).execute().use { res ->
                lastCode = res.code
                if (res.code == 204) return@use
                if (res.isSuccessful) body = res.body?.string().orEmpty()
            }
            if (lastCode != 204) break
            try { Thread.sleep(250L) } catch (_: InterruptedException) { break }
        }
        if (lastCode !in 200..299 || lastCode == 204 || body.isBlank()) {
            Log.w(DIAG_TAG, "jsonCatalog ${siteName.ifBlank { siteUrl }} ($endpoint) HTTP $lastCode bodyLen=${body.length}")
            return emptyList()
        }
        val root = JSONObject(body)
        val rawStreams = root.opt("streams") ?: return emptyList()
        val matches = ArrayList<MatchedPage>()
        if (rawStreams is JSONArray) {
            for (i in 0 until rawStreams.length()) {
                val group = rawStreams.optJSONObject(i) ?: continue
                val list = group.optJSONArray("streams") ?: continue
                for (j in 0 until list.length()) {
                    val stream = list.optJSONObject(j) ?: continue
                    val sources = ArrayList<JSONObject>()
                    sources.add(stream)
                    val subs = stream.optJSONArray("substreams")
                    if (subs != null) for (k in 0 until subs.length()) subs.optJSONObject(k)?.let { sources.add(it) }
                    for (src in sources) {
                        val path = src.optString("uri_name", "")
                        if (!Regex("^[a-z0-9/_-]+$", RegexOption.IGNORE_CASE).matches(path)) continue
                        val url = URL(URL(siteUrl), "/live/$path").toString()
                        val embed = unescapeJsonUrl(src.optString("iframe", ""))
                        if (!embed.startsWith("http://", true) && !embed.startsWith("https://", true)) continue
                        val title = stream.optString("name", path)
                        val (matched, score) = scoreKeywordMatch(title, url, keywords)
                        if (score > 0) matches.add(MatchedPage(url, title, matched, score, siteUrl, siteName, embed))
                    }
                }
            }
        } else if (rawStreams is JSONObject) {
            for (category in rawStreams.keys()) {
                if (!Regex("^[a-z0-9-]+$", RegexOption.IGNORE_CASE).matches(category)) continue
                val list = rawStreams.optJSONArray(category) ?: continue
                for (j in 0 until list.length()) {
                    val stream = list.optJSONObject(j) ?: continue
                    val key = stream.optString("stream_key", "")
                    if (!Regex("^[a-z0-9-]+$", RegexOption.IGNORE_CASE).matches(key)) continue
                    val url = URL(URL(siteUrl), "/player/$category/$key").toString()
                    val title = stream.optString("name", key)
                    val (matched, score) = scoreKeywordMatch(title, url, keywords)
                    if (score > 0) matches.add(MatchedPage(url, title, matched, score, siteUrl, siteName))
                }
            }
        }
        Log.i(DIAG_TAG, "jsonCatalog ${siteName.ifBlank { siteUrl }} ($endpoint) HTTP $lastCode -> ${matches.size} match(es)")
        return matches.sortedByDescending { it.score }
    }

    fun fetchAndScrapeSite(http: OkHttpClient, site: SourceSite, keywords: List<String>, timeoutMs: Long = 4500L): SiteScrapeResult {
        val cached = listingCache[site.url]
        if (cached != null && System.currentTimeMillis() - cached.at < 45_000L) {
            val summary = extractMatchingLinksDetailed(cached.html, cached.url, keywords, site.name)
            val dynShell = DYNAMIC_SHELL_REGEX.containsMatchIn(cached.html)
            val jsonEp = jsonCatalogEndpoint(cached.html, cached.url)
            Log.i(
                DIAG_TAG,
                "scrapeSite(cache) ${site.name} (${cached.url}): htmlLen=${cached.html.length} raw=${summary.rawAnchorsCount} safe=${summary.safeAnchorsCount} matches=${summary.matches.size} gate=${summary.detectedGate} dyn=$dynShell json=$jsonEp"
            )
            return SiteScrapeResult(
                siteUrl = cached.url,
                matches = summary.matches,
                detectedGate = summary.detectedGate,
                dynamicShell = dynShell,
                jsonCatalogEndpoint = jsonEp,
                httpStatus = 200,
                htmlLength = cached.html.length,
                fromCache = true,
                rawAnchorsCount = summary.rawAnchorsCount,
                safeAnchorsCount = summary.safeAnchorsCount,
                rejectedSamples = summary.rejectedSamples,
                unmatchedSamples = summary.unmatchedSamples,
                htmlPreview = if (summary.matches.isEmpty()) compactPreview(cached.html) else ""
            )
        }

        var initialHost = try { URI(site.url).host?.lowercase().orEmpty() } catch (_: Exception) { "" }
        val client = http.newBuilder()
            .followRedirects(false)
            .followSslRedirects(false)
            .callTimeout(timeoutMs, TimeUnit.MILLISECONDS)
            .build()

        return try {
            var currentUrl = site.url
            var html = ""
            var statusCode = 0
            for (hop in 0..5) {
                if (LocalAdBlocker.isBlocked(currentUrl)) {
                    Log.w(DIAG_TAG, "scrapeSite ${site.name} blocked current URL $currentUrl")
                    return SiteScrapeResult(currentUrl, blockedRedirect = "Blocked ad URL on ${site.name}")
                }
                val req = Request.Builder()
                    .url(currentUrl)
                    .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36")
                    .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                    .header("Accept-Language", "en-US,en;q=0.9")
                    .get()
                    .build()
                client.newCall(req).execute().use { res ->
                    statusCode = res.code
                    if (statusCode in 300..399) {
                        val loc = res.header("Location") ?: ""
                        if (loc.isBlank()) {
                            html = res.body?.string().orEmpty()
                            return@use
                        }
                        val nextUrl = URL(URL(currentUrl), loc).toString()
                        val nextHost = URI(nextUrl).host?.lowercase().orEmpty()
                        if (LocalAdBlocker.isBlocked(nextUrl)) {
                            Log.w(DIAG_TAG, "scrapeSite ${site.name} blocked ad redirect $nextUrl")
                            return SiteScrapeResult(currentUrl, blockedRedirect = "Blocked ad redirect to $nextUrl", httpStatus = statusCode)
                        }
                        if (!LocalAdBlocker.isSameSiteFamily(nextHost, initialHost)) {
                            val nextPath = try { URI(nextUrl).path.orEmpty() } catch (_: Exception) { "" }
                            val curPath = try { URI(currentUrl).path.orEmpty() } catch (_: Exception) { "" }
                            val isRootMigration = !site.automatic &&
                                (nextPath.isEmpty() || nextPath == "/" || nextPath == curPath) &&
                                NON_STREAM_LINK_HOSTS.none { LocalAdBlocker.matchesDomain(nextHost, it) }
                            if (isRootMigration && nextHost.isNotBlank()) {
                                Log.i(DIAG_TAG, "scrapeSite ${site.name} following domain migration $initialHost -> $nextHost")
                                initialHost = nextHost
                            } else {
                                Log.w(DIAG_TAG, "scrapeSite ${site.name} blocked off-site redirect $nextHost (from $initialHost)")
                                return SiteScrapeResult(currentUrl, blockedRedirect = "Blocked off-site redirect to $nextHost", httpStatus = statusCode)
                            }
                        }
                        currentUrl = nextUrl
                    } else {
                        html = res.body?.string().orEmpty()
                    }
                }
                if (statusCode !in 300..399) break
            }

            val summary = extractMatchingLinksDetailed(html, currentUrl, keywords, site.name)
            val dynShell = DYNAMIC_SHELL_REGEX.containsMatchIn(html)
            val jsonEp = jsonCatalogEndpoint(html, currentUrl)
            if (statusCode in 200..299 && summary.detectedGate == null && html.length < 2 * 1024 * 1024) {
                if (listingCache.size >= 80) listingCache.clear()
                listingCache[site.url] = CachedListing(currentUrl, html, System.currentTimeMillis())
            }
            Log.i(
                DIAG_TAG,
                "scrapeSite ${site.name} ($currentUrl): HTTP=$statusCode htmlLen=${html.length} raw=${summary.rawAnchorsCount} safe=${summary.safeAnchorsCount} matches=${summary.matches.size} gate=${summary.detectedGate} dyn=$dynShell json=$jsonEp"
            )
            if (summary.detectedGate != null) {
                return SiteScrapeResult(
                    siteUrl = currentUrl,
                    detectedGate = summary.detectedGate,
                    httpStatus = statusCode,
                    htmlLength = html.length,
                    rawAnchorsCount = summary.rawAnchorsCount,
                    safeAnchorsCount = summary.safeAnchorsCount,
                    rejectedSamples = summary.rejectedSamples,
                    unmatchedSamples = summary.unmatchedSamples,
                    htmlPreview = compactPreview(html)
                )
            }
            SiteScrapeResult(
                siteUrl = currentUrl,
                matches = summary.matches,
                dynamicShell = dynShell,
                jsonCatalogEndpoint = jsonEp,
                error = if (statusCode !in 200..299 && summary.matches.isEmpty()) "HTTP $statusCode" else "",
                httpStatus = statusCode,
                htmlLength = html.length,
                rawAnchorsCount = summary.rawAnchorsCount,
                safeAnchorsCount = summary.safeAnchorsCount,
                rejectedSamples = summary.rejectedSamples,
                unmatchedSamples = summary.unmatchedSamples,
                htmlPreview = if (summary.matches.isEmpty() || statusCode !in 200..299) compactPreview(html) else ""
            )
        } catch (e: Exception) {
            Log.w(DIAG_TAG, "scrapeSite ${site.name} (${site.url}) exception: ${e.message}")
            SiteScrapeResult(site.url, error = e.message ?: "Scrape error")
        }
    }
}
