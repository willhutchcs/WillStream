package com.willstream.tv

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

data class SiteScrapeResult(
    val siteUrl: String,
    val matches: List<MatchedPage> = emptyList(),
    val detectedGate: String? = null,
    val blockedRedirect: String? = null,
    val dynamicShell: Boolean = false,
    val jsonCatalogEndpoint: String = "",
    val error: String = ""
)

object LocalSiteScraper {

    private val NON_STREAM_LINK_HOSTS = setOf(
        "google.com", "www.google.com", "facebook.com", "www.facebook.com",
        "twitter.com", "x.com", "instagram.com", "t.me", "discord.gg",
        "discord.com", "youtube.com", "youtu.be"
    )

    private val UTILITY_PATH_REGEX = Regex("""/(login|signin|signup|register|privacy|terms|tos|dmca|contact|about|faq|cookie|advertise)(/|$|\?)""", RegexOption.IGNORE_CASE)
    private val DYNAMIC_SHELL_REGEX = Regex("""<script[^>]+type=["']module["']|__NUXT_DATA__|__NEXT_DATA__|<div[^>]+id=["'](?:root|app|__next)["']""", RegexOption.IGNORE_CASE)
    private val SF_FETCH_STREAMS = Regex("""(?:sfFetch|fetch)\s*\(\s*['"]/streams['"]\s*\)""", RegexOption.IGNORE_CASE)
    private val API_BASE_REGEX = Regex("""\bapiBase\s*:\s*["'](https?://[^"']+/api)["']""", RegexOption.IGNORE_CASE)
    private val BLOCK_CONTAINER_REGEX = Regex("""<(tr|li|article|section|div)\b[^>]*>([\s\S]{1,1200}?)</\1>""", RegexOption.IGNORE_CASE)
    private val ANCHOR_REGEX = Regex("""<a\b([^>]*)>([\s\S]{0,250}?)</a>""", RegexOption.IGNORE_CASE)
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

    fun resolveSafeCandidateHref(rawHref: String, baseUrl: String): String? {
        val cleaned = decodeHtmlEntities(rawHref).trim()
        if (cleaned.isEmpty() || cleaned.startsWith("#") ||
            cleaned.startsWith("javascript:", true) || cleaned.startsWith("mailto:", true) ||
            cleaned.startsWith("tel:", true) || cleaned.startsWith("data:", true)
        ) return null

        val resolved = try {
            URL(URL(baseUrl), cleaned).toString()
        } catch (_: Exception) {
            return null
        }
        val uri = try {
            URI(resolved)
        } catch (_: Exception) {
            return null
        }
        if (uri.scheme != "http" && uri.scheme != "https") return null
        val host = uri.host?.lowercase() ?: return null
        if (NON_STREAM_LINK_HOSTS.any { LocalAdBlocker.matchesDomain(host, it) }) return null
        if (UTILITY_PATH_REGEX.containsMatchIn(uri.path.orEmpty())) return null
        if (LocalAdBlocker.isBlocked(resolved)) return null
        return resolved
    }

    fun rankMatchedLinks(rawLinks: List<RawLink>, baseUrl: String, keywords: List<String>, siteName: String = ""): List<MatchedPage> {
        if (keywords.isEmpty()) return emptyList()
        val byUrl = LinkedHashMap<String, MatchedPage>()
        for (item in rawLinks) {
            val resolved = resolveSafeCandidateHref(item.href, baseUrl) ?: continue
            if (resolved == baseUrl) continue
            val linkText = stripHtmlText(item.text)
            val containerText = stripHtmlText(item.containerText)
            val attrTitle = stripHtmlText(item.title)
            val bounded = if (containerText.length <= 320) containerText else ""
            val searchable = listOf(linkText, attrTitle, bounded).filter { it.isNotEmpty() }.joinToString(" ")
            val (matched, baseScore) = scoreKeywordMatch(searchable, resolved, keywords)
            if (matched.isEmpty()) continue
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
        return byUrl.values.sortedByDescending { it.score }
    }

    fun extractMatchingLinksFromHtml(html: String, baseUrl: String, keywords: List<String>, siteName: String = ""): Pair<List<MatchedPage>, String?> {
        val gate = LocalIframeExtractor.detectAntiBotGate(html)
        val rawLinks = ArrayList<RawLink>()
        for (block in BLOCK_CONTAINER_REGEX.findAll(html)) {
            val inner = block.groupValues[2]
            for (a in ANCHOR_REGEX.findAll(inner)) {
                val attrs = parseAttributes(a.groupValues[1])
                val href = attrs["href"].orEmpty().ifBlank { attrs["data-href"].orEmpty() }
                if (href.isBlank()) continue
                rawLinks.add(RawLink(href, a.groupValues[2], inner, attrs["title"].orEmpty().ifBlank { attrs["aria-label"].orEmpty() }))
            }
        }
        for (a in ANCHOR_REGEX.findAll(html)) {
            val attrs = parseAttributes(a.groupValues[1])
            val href = attrs["href"].orEmpty().ifBlank { attrs["data-href"].orEmpty() }
            if (href.isBlank()) continue
            rawLinks.add(RawLink(href, a.groupValues[2], "", attrs["title"].orEmpty().ifBlank { attrs["aria-label"].orEmpty() }))
        }
        return Pair(rankMatchedLinks(rawLinks, baseUrl, keywords, siteName), gate)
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
        val req = Request.Builder().url(endpoint).header("Accept", "application/json").get().build()
        client.newCall(req).execute().use { res ->
            if (!res.isSuccessful || res.code == 204) return emptyList()
            val root = JSONObject(res.body?.string().orEmpty())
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
                            val embed = src.optString("iframe", "")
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
            return matches.sortedByDescending { it.score }
        }
    }

    fun fetchAndScrapeSite(http: OkHttpClient, site: SourceSite, keywords: List<String>, timeoutMs: Long = 4500L): SiteScrapeResult {
        val cached = listingCache[site.url]
        if (cached != null && System.currentTimeMillis() - cached.at < 45_000L) {
            val (matches, gate) = extractMatchingLinksFromHtml(cached.html, cached.url, keywords, site.name)
            return SiteScrapeResult(
                siteUrl = cached.url,
                matches = matches,
                detectedGate = gate,
                dynamicShell = DYNAMIC_SHELL_REGEX.containsMatchIn(cached.html),
                jsonCatalogEndpoint = jsonCatalogEndpoint(cached.html, cached.url)
            )
        }

        val initialHost = try { URI(site.url).host?.lowercase().orEmpty() } catch (_: Exception) { "" }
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
                    return SiteScrapeResult(currentUrl, blockedRedirect = "Blocked ad URL on ${site.name}")
                }
                val req = Request.Builder()
                    .url(currentUrl)
                    .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36")
                    .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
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
                            return SiteScrapeResult(currentUrl, blockedRedirect = "Blocked ad redirect to $nextUrl")
                        }
                        if (!LocalAdBlocker.isSameSiteFamily(nextHost, initialHost)) {
                            return SiteScrapeResult(currentUrl, blockedRedirect = "Blocked off-site redirect to $nextHost")
                        }
                        currentUrl = nextUrl
                    } else {
                        html = res.body?.string().orEmpty()
                    }
                }
                if (statusCode !in 300..399) break
            }

            val (matches, gate) = extractMatchingLinksFromHtml(html, currentUrl, keywords, site.name)
            if (statusCode in 200..299 && gate == null && html.length < 2 * 1024 * 1024) {
                if (listingCache.size >= 80) listingCache.clear()
                listingCache[site.url] = CachedListing(currentUrl, html, System.currentTimeMillis())
            }
            if (gate != null) {
                return SiteScrapeResult(currentUrl, detectedGate = gate)
            }
            SiteScrapeResult(
                siteUrl = currentUrl,
                matches = matches,
                dynamicShell = DYNAMIC_SHELL_REGEX.containsMatchIn(html),
                jsonCatalogEndpoint = jsonCatalogEndpoint(html, currentUrl),
                error = if (statusCode !in 200..299 && matches.isEmpty()) "HTTP $statusCode" else ""
            )
        } catch (e: Exception) {
            SiteScrapeResult(site.url, error = e.message ?: "Scrape error")
        }
    }
}
