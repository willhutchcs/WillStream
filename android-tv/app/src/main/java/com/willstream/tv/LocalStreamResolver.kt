package com.willstream.tv

import android.content.Context
import android.util.Log
import okhttp3.OkHttpClient
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.util.Collections
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class LocalStreamResolver(
    private val context: Context,
    private val http: OkHttpClient,
    private val sourceStore: LocalSourceStore,
    private val prefs: Prefs
) {

    companion object {
        private const val DIAG_TAG = "WillStreamDiag"
        private const val MAX_DIAG_CHARS = 44_000
    }

    private fun serializeDiagnostics(root: JSONObject): String {
        val raw = root.toString(2)
        if (raw.length <= MAX_DIAG_CHARS) return raw
        // Drop verbose previews/unmatched samples first so JSON remains valid
        val sources = root.optJSONArray("sources")
        if (sources != null) {
            for (i in 0 until sources.length()) {
                val obj = sources.optJSONObject(i) ?: continue
                obj.remove("htmlPreview")
                val u = obj.optJSONArray("unmatchedSamples")
                if (u != null && u.length() > 4) {
                    val shortArr = JSONArray()
                    for (k in 0 until 4) shortArr.put(u.optString(k))
                    obj.put("unmatchedSamples", shortArr)
                }
            }
        }
        val extracts = root.optJSONArray("pageExtracts")
        if (extracts != null) {
            for (i in 0 until extracts.length()) {
                extracts.optJSONObject(i)?.remove("htmlPreview")
            }
        }
        val trimmed = root.toString(2)
        return if (trimmed.length <= MAX_DIAG_CHARS) trimmed else JSONObject()
            .put("truncated", true)
            .put("note", "Full trace logged to logcat tag WillStreamDiag")
            .put("outcome", root.optString("outcome"))
            .put("error", root.optString("error"))
            .put("game", root.optString("game"))
            .put("sources", root.optJSONArray("sources"))
            .put("probedTargets", root.optJSONArray("probedTargets"))
            .toString(2)
            .take(MAX_DIAG_CHARS)
    }

    private data class EmbedTarget(
        val rawInput: String,
        val embedUrl: String,
        val referer: String,
        val title: String,
        val siteName: String,
        val siteUrl: String
    )

    private data class ProbedEntry(
        val target: EmbedTarget,
        val probe: EmbedProbeResult
    )

    fun resolveGame(
        game: GameInfo,
        maxResults: Int = 5,
        cancelled: AtomicBoolean,
        onProgress: (String) -> Unit
    ): StreamResolution {
        val rawKeywords = game.searchKeywords()
        val keywords = LocalSiteScraper.parseKeywords(rawKeywords)
        if (keywords.isEmpty()) {
            return StreamResolution(ArrayList(), "No search keywords for game.")
        }

        val sources = sourceStore.getAllEnabledSources(prefs, allowCatalogFetch = true)
        val diagRoot = JSONObject()
            .put("schemaVersion", 2)
            .put("platform", "android-tv-standalone")
            .put("game", game.shortMatchup())
            .put("league", game.league)
            .put("keywords", JSONArray(keywords))
            .put("autoCatalogEnabled", prefs.autoCatalogEnabled)
            .put("sourceCount", sources.size)

        if (sources.isEmpty()) {
            diagRoot.put("outcome", "no-sources").put("error", "No stream sources enabled in Settings.")
            return StreamResolution(ArrayList(), "No stream sources enabled in Settings.", serializeDiagnostics(diagRoot))
        }

        val rankedSources = sources.sortedByDescending { source ->
            val hist = sourceStore.sourceScore(source.url)
            val sports4uBoost = if (game.league.startsWith("ncaa") && LocalSiteScraper.isSports4u(source.url)) 1.0 else 0.0
            hist + sports4uBoost
        }

        Log.i(DIAG_TAG, "resolveGame start: ${game.shortMatchup()} keywords=$keywords sources=${rankedSources.map { it.url }}")
        onProgress("Searching ${rankedSources.size} source site(s)\u2026")
        val pool = Executors.newFixedThreadPool(4)
        val siteDiagArr = JSONArray()
        val wvScrapeDiagArr = JSONArray()
        val matchedPagesDiagArr = JSONArray()
        val pageExtractDiagList = Collections.synchronizedList(ArrayList<JSONObject>())
        val probedDiagList = Collections.synchronizedList(ArrayList<JSONObject>())

        fun buildDiag(outcome: String, error: String = "", candidateCount: Int = 0): String {
            diagRoot.put("outcome", outcome)
                .put("candidateCount", candidateCount)
                .put("sources", siteDiagArr)
            if (error.isNotBlank()) diagRoot.put("error", error)
            if (wvScrapeDiagArr.length() > 0) diagRoot.put("webViewScrapes", wvScrapeDiagArr)
            if (matchedPagesDiagArr.length() > 0) diagRoot.put("matchedPages", matchedPagesDiagArr)
            if (pageExtractDiagList.isNotEmpty()) {
                val arr = JSONArray()
                synchronized(pageExtractDiagList) { for (o in pageExtractDiagList) arr.put(o) }
                diagRoot.put("pageExtracts", arr)
            }
            if (probedDiagList.isNotEmpty()) {
                val arr = JSONArray()
                synchronized(probedDiagList) { for (o in probedDiagList) arr.put(o) }
                diagRoot.put("probedTargets", arr)
            }
            return serializeDiagnostics(diagRoot)
        }

        try {
            val siteErrors = ArrayList<String>()
            val allMatches = ArrayList<MatchedPage>()
            val dynamicFallbacks = ArrayList<SourceSite>()
            val staticResults = ArrayList<Pair<SourceSite, SiteScrapeResult>>(rankedSources.size)

            val scrapeFutures = rankedSources.map { site ->
                pool.submit(Callable {
                    if (cancelled.get()) return@Callable SiteScrapeResult(site.url)
                    if (LocalSiteScraper.isSports4u(site.url)) {
                        val m = try {
                            LocalSiteScraper.searchSports4u(http, site.url, keywords, site.name)
                        } catch (e: Exception) {
                            return@Callable SiteScrapeResult(site.url, error = e.message ?: "Sports4U failed")
                        }
                        return@Callable SiteScrapeResult(site.url, matches = m, httpStatus = 200)
                    }
                    val staticRes = LocalSiteScraper.fetchAndScrapeSite(http, site, keywords)
                    if (staticRes.matches.isNotEmpty()) return@Callable staticRes
                    if (staticRes.jsonCatalogEndpoint.isNotBlank()) {
                        val catalog = try {
                            LocalSiteScraper.searchJsonStreamCatalog(http, site.url, staticRes.jsonCatalogEndpoint, keywords, site.name)
                        } catch (e: Exception) {
                            return@Callable staticRes.copy(error = "JSON catalog failed: ${e.message}")
                        }
                        if (catalog.isNotEmpty()) return@Callable staticRes.copy(matches = catalog)
                    }
                    staticRes
                })
            }

            for ((idx, future) in scrapeFutures.withIndex()) {
                if (cancelled.get()) return StreamResolution(ArrayList(), "Cancelled", buildDiag("cancelled"))
                val site = rankedSources[idx]
                val res = try { future.get() } catch (e: Exception) { SiteScrapeResult(site.url, error = e.message ?: "Failed") }
                staticResults.add(Pair(site, res))

                val sJson = JSONObject()
                    .put("name", site.name)
                    .put("url", site.url)
                    .put("finalUrl", res.siteUrl)
                    .put("automatic", site.automatic)
                    .put("httpStatus", res.httpStatus)
                    .put("fromCache", res.fromCache)
                    .put("htmlLength", res.htmlLength)
                    .put("rawAnchors", res.rawAnchorsCount)
                    .put("safeAnchors", res.safeAnchorsCount)
                    .put("matches", res.matches.size)
                    .put("dynamicShell", res.dynamicShell)
                if (res.jsonCatalogEndpoint.isNotBlank()) sJson.put("jsonCatalogEndpoint", res.jsonCatalogEndpoint)
                if (res.detectedGate != null) sJson.put("detectedGate", res.detectedGate)
                if (res.blockedRedirect != null) sJson.put("blockedRedirect", res.blockedRedirect)
                if (res.error.isNotBlank()) sJson.put("error", res.error)
                if (res.matches.isNotEmpty()) sJson.put("matchedUrls", JSONArray(res.matches.take(5).map { "${it.url} [score=${it.score}, kw=${it.matchedKeywords}]" }))
                if (res.rejectedSamples.isNotEmpty()) sJson.put("rejectedSamples", JSONArray(res.rejectedSamples))
                if (res.unmatchedSamples.isNotEmpty()) sJson.put("unmatchedSamples", JSONArray(res.unmatchedSamples))
                if (res.htmlPreview.isNotBlank()) sJson.put("htmlPreview", res.htmlPreview)
                siteDiagArr.put(sJson)

                if (res.detectedGate != null) siteErrors.add("${site.name}: ${res.detectedGate}")
                else if (res.blockedRedirect != null) siteErrors.add("${site.name}: ${res.blockedRedirect}")
                else if (res.error.isNotBlank()) siteErrors.add("${site.name}: ${res.error}")
                allMatches.addAll(res.matches)
                if (res.matches.isEmpty() && res.detectedGate == null && res.blockedRedirect == null && !LocalSiteScraper.isSports4u(site.url)) {
                    dynamicFallbacks.add(site)
                }
            }

            if (allMatches.isEmpty() && dynamicFallbacks.isNotEmpty() && !cancelled.get()) {
                // Prioritize manual sources and detected dynamic shells for WebView fallback
                val sortedFallbacks = dynamicFallbacks.sortedByDescending { site ->
                    val r = staticResults.firstOrNull { it.first.url == site.url }?.second
                    (if (!site.automatic) 4 else 0) + (if (r?.dynamicShell == true) 2 else 0) + (if (r != null && r.httpStatus !in 200..299) 1 else 0)
                }.take(6)
                onProgress("Checking ${sortedFallbacks.size} site(s) in WebView\u2026")
                for (site in sortedFallbacks) {
                    if (cancelled.get()) return StreamResolution(ArrayList(), "Cancelled", buildDiag("cancelled"))
                    var wvDbg: JSONObject? = null
                    val dyn = WebViewStreamExtractor.scrapeSite(context, site, keywords, cancelled) { wvDbg = it }
                    if (wvDbg != null) wvScrapeDiagArr.put(wvDbg)
                    allMatches.addAll(dyn)
                    if (dyn.isNotEmpty()) break
                }
            }

            val dedupPages = LinkedHashMap<String, MatchedPage>()
            for (m in allMatches.sortedByDescending { it.score }) {
                val prev = dedupPages[m.url]
                if (prev == null || m.score > prev.score) dedupPages[m.url] = m
            }
            val matchedPages = ArrayList<MatchedPage>()
            val perSiteCount = HashMap<String, Int>()
            for (p in dedupPages.values) {
                val count = perSiteCount[p.siteName] ?: 0
                if (count >= 2) continue
                matchedPages.add(p)
                matchedPagesDiagArr.put(
                    JSONObject()
                        .put("site", p.siteName)
                        .put("url", p.url)
                        .put("title", p.title)
                        .put("score", p.score)
                        .put("keywords", JSONArray(p.matchedKeywords))
                        .put("embedUrl", p.embedUrl)
                )
                perSiteCount[p.siteName] = count + 1
                if (matchedPages.size >= maxOf(6, rankedSources.size * 2)) break
            }

            if (matchedPages.isEmpty()) {
                val err = if (siteErrors.isNotEmpty()) siteErrors[0] else "No matching streams found on ${rankedSources.size} site(s)."
                Log.w(DIAG_TAG, "resolveGame no matched pages for ${game.shortMatchup()}: $err")
                return StreamResolution(ArrayList(), err, buildDiag("no-matched-pages", err))
            }

            onProgress("Extracting iframe sources from ${matchedPages.size} match link(s)\u2026")
            val assembled = ArrayList<EmbedTarget>()
            val seenEmbeds = HashSet<String>()

            val extractFutures = matchedPages.map { page ->
                pool.submit(Callable {
                    if (cancelled.get()) return@Callable emptyList<EmbedTarget>()
                    val pDiag = JSONObject().put("pageUrl", page.url).put("site", page.siteName)
                    if (page.embedUrl.isNotBlank()) {
                        pDiag.put("directCatalogEmbed", page.embedUrl)
                        pageExtractDiagList.add(pDiag)
                        return@Callable listOf(
                            EmbedTarget(page.url, page.embedUrl, page.url, page.title, page.siteName, page.sourceUrl)
                        )
                    }
                    val staticExt = LocalIframeExtractor.fetchAndExtract(http, page.url, page.sourceUrl)
                    pDiag.put("httpStatus", staticExt.httpStatus)
                        .put("htmlLength", staticExt.htmlLength)
                        .put("staticCandidates", staticExt.candidates.size)
                        .put("playerLinks", staticExt.playerLinks.size)
                        .put("directPlayer", staticExt.directPlayer)
                    if (staticExt.error.isNotBlank()) pDiag.put("error", staticExt.error)
                    if (staticExt.detectedGate != null) pDiag.put("detectedGate", staticExt.detectedGate)
                    if (staticExt.rawIframeUrls.isNotEmpty()) pDiag.put("rawIframeUrls", JSONArray(staticExt.rawIframeUrls))
                    if (staticExt.filteredReasons.isNotEmpty()) pDiag.put("filteredReasons", JSONArray(staticExt.filteredReasons))
                    if (staticExt.htmlPreview.isNotBlank()) pDiag.put("htmlPreview", staticExt.htmlPreview)

                    val out = ArrayList<EmbedTarget>()
                    for (c in staticExt.candidates) {
                        out.add(EmbedTarget(page.url, c.url, staticExt.sourceUrl, "${page.title} (${c.hostname})", page.siteName, page.sourceUrl))
                    }
                    if (out.isEmpty()) {
                        for (c in staticExt.playerLinks) {
                            out.add(EmbedTarget(page.url, c.url, staticExt.sourceUrl, "${page.title} (${c.hostname})", page.siteName, page.sourceUrl))
                        }
                    }
                    if (out.isEmpty() && staticExt.directPlayer) {
                        out.add(EmbedTarget(page.url, page.url, page.sourceUrl, page.title, page.siteName, page.sourceUrl))
                    }
                    if (out.isEmpty() && staticExt.detectedGate == null && !cancelled.get()) {
                        var wvExtDbg: JSONObject? = null
                        val wvCands = WebViewStreamExtractor.extractIframes(context, page.url, page.sourceUrl, cancelled) { wvExtDbg = it }
                        if (wvExtDbg != null) pDiag.put("webViewExtract", wvExtDbg)
                        for (c in wvCands) {
                            out.add(EmbedTarget(page.url, c.url, page.url, "${page.title} (${c.hostname})", page.siteName, page.sourceUrl))
                        }
                    }
                    pDiag.put("assembledTargets", out.size)
                    pageExtractDiagList.add(pDiag)
                    out
                })
            }

            for (future in extractFutures) {
                if (cancelled.get()) return StreamResolution(ArrayList(), "Cancelled", buildDiag("cancelled"))
                val list = try { future.get() } catch (_: Exception) { emptyList() }
                for (t in list) {
                    if (seenEmbeds.add(t.embedUrl)) assembled.add(t)
                }
            }

            if (assembled.isEmpty()) {
                val err = "Found ${matchedPages.size} match link(s), but none exposed a player."
                Log.w(DIAG_TAG, "resolveGame no assembled iframes for ${game.shortMatchup()}")
                return StreamResolution(ArrayList(), err, buildDiag("no-iframes-extracted", err))
            }

            val targetsToProbe = ArrayList<EmbedTarget>()
            val pickedEmbeds = HashSet<String>()
            val pickedSites = HashSet<String>()
            val targetLimit = 6
            for (t in assembled) {
                if (targetsToProbe.size >= targetLimit) break
                if (pickedSites.add(t.siteName)) {
                    targetsToProbe.add(t)
                    pickedEmbeds.add(t.embedUrl)
                }
            }
            for (t in assembled) {
                if (targetsToProbe.size >= targetLimit) break
                if (pickedEmbeds.add(t.embedUrl)) targetsToProbe.add(t)
            }

            onProgress("Probing ${targetsToProbe.size} iframe(s) for best stream\u2026")
            var probedDone = 0
            val probeFutures = targetsToProbe.map { target ->
                pool.submit(Callable {
                    if (cancelled.get()) return@Callable ProbedEntry(target, EmbedProbeResult(ok = false, kind = "cancelled"))
                    val probe = if (target.embedUrl.contains(".m3u8", true) || target.embedUrl.contains(".mpd", true)) {
                        val m = LocalBitrateProbe.measureManifestBitrate(http, target.embedUrl, target.referer)
                        EmbedProbeResult(
                            ok = m.ok,
                            bitrateBps = m.bitrateBps,
                            width = m.width,
                            height = m.height,
                            kind = m.kind,
                            manifestUrl = m.manifestUrl,
                            embedUrl = target.embedUrl,
                            referer = target.referer,
                            error = m.error,
                            elapsedMs = m.elapsedMs
                        )
                    } else {
                        WebViewStreamExtractor.probeEmbed(context, http, target.embedUrl, target.referer, cancelled)
                    }
                    probedDiagList.add(
                        JSONObject()
                            .put("embedUrl", target.embedUrl)
                            .put("site", target.siteName)
                            .put("ok", probe.ok)
                            .put("kind", probe.kind)
                            .put("bitrateBps", probe.bitrateBps)
                            .put("manifestUrl", probe.manifestUrl)
                            .put("error", probe.error)
                            .put("debugNote", probe.debugNote)
                            .put("elapsedMs", probe.elapsedMs)
                    )
                    if (probe.ok) {
                        sourceStore.record(target.embedUrl, success = 1.0, latencyMs = probe.elapsedMs.toDouble())
                        if (target.siteUrl.isNotBlank()) sourceStore.record(target.siteUrl, success = 1.0, latencyMs = probe.elapsedMs.toDouble())
                    } else if (probe.kind != "cancelled") {
                        sourceStore.record(target.embedUrl, failure = 1.0)
                    }
                    synchronized(this) {
                        probedDone += 1
                        onProgress("Probing iframe streams $probedDone/${targetsToProbe.size}\u2026")
                    }
                    ProbedEntry(target, probe)
                })
            }

            val probed = ArrayList<ProbedEntry>()
            for (f in probeFutures) {
                if (cancelled.get()) return StreamResolution(ArrayList(), "Cancelled", buildDiag("cancelled"))
                try {
                    val item = f.get()
                    if (item.probe.ok && (item.probe.manifestUrl.isNotBlank() || item.probe.embedUrl.isNotBlank())) {
                        probed.add(item)
                    }
                } catch (_: Exception) {
                }
            }

            if (probed.isEmpty()) {
                val err = "Matched players did not expose a playable stream or iframe."
                Log.w(DIAG_TAG, "resolveGame no playable streams after probing ${targetsToProbe.size} targets")
                return StreamResolution(ArrayList(), err, buildDiag("probe-failed", err))
            }

            probed.sortWith(
                compareByDescending<ProbedEntry> { it.probe.manifestUrl.isNotBlank() }
                    .thenByDescending { sourceStore.candidateScore(it.target.embedUrl, it.probe.bitrateBps, it.probe.ok) }
                    .thenByDescending { it.probe.bitrateBps }
                    .thenByDescending { it.probe.width * it.probe.height }
                    .thenBy { it.probe.elapsedMs }
            )

            val limited = probed.take(maxResults)
            val hosts = limited.map { entry ->
                LocalBitrateProbe.extractWebsiteHost(entry.target.rawInput, LocalBitrateProbe.extractWebsiteHost(entry.target.embedUrl))
            }
            val hostTotals = HashMap<String, Int>()
            for (h in hosts) hostTotals[h] = (hostTotals[h] ?: 0) + 1
            val hostSeen = HashMap<String, Int>()

            val candidates = ArrayList<StreamCandidate>(limited.size)
            val isNba = game.league.equals("nba", ignoreCase = true)
            for ((idx, entry) in limited.withIndex()) {
                val host = hosts[idx]
                val totalForHost = hostTotals[host] ?: 1
                val seq = (hostSeen[host] ?: 0) + 1
                hostSeen[host] = seq
                val shortTitle = if (totalForHost > 1) "$host $seq" else host
                val stab = (sourceStore.stability(entry.target.embedUrl) * 100.0).toInt().coerceIn(0, 100)
                candidates.add(
                    StreamCandidate(
                        title = shortTitle,
                        websiteHost = host,
                        bitrateBps = entry.probe.bitrateBps,
                        bitrateLabel = LocalBitrateProbe.formatBitrate(entry.probe.bitrateBps),
                        width = entry.probe.width,
                        height = entry.probe.height,
                        kind = entry.probe.kind,
                        isNba = isNba,
                        proxySessionId = "",
                        proxyUrl = "",
                        manifestUrl = entry.probe.manifestUrl,
                        referer = entry.probe.referer,
                        origin = entry.probe.origin,
                        sourceUrl = entry.probe.embedUrl.ifBlank { entry.target.embedUrl },
                        listingSourceUrl = entry.target.siteUrl,
                        stability = stab,
                        userAgent = entry.probe.userAgent
                    )
                )
            }
            return StreamResolution(candidates, diagnosticsJson = buildDiag("ok", candidateCount = candidates.size))
        } finally {
            pool.shutdownNow()
        }
    }
}
