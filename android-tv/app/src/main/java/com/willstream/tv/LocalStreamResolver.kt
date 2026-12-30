package com.willstream.tv

import android.content.Context
import okhttp3.OkHttpClient
import java.net.URI
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class LocalStreamResolver(
    private val context: Context,
    private val http: OkHttpClient,
    private val sourceStore: LocalSourceStore,
    private val prefs: Prefs
) {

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
        if (sources.isEmpty()) {
            return StreamResolution(ArrayList(), "No stream sources enabled in Settings.")
        }

        val rankedSources = sources.sortedByDescending { source ->
            val hist = sourceStore.sourceScore(source.url)
            val sports4uBoost = if (game.league.startsWith("ncaa") && LocalSiteScraper.isSports4u(source.url)) 1.0 else 0.0
            hist + sports4uBoost
        }

        onProgress("Searching ${rankedSources.size} source site(s)\u2026")
        val pool = Executors.newFixedThreadPool(4)
        try {
            val siteErrors = ArrayList<String>()
            val allMatches = ArrayList<MatchedPage>()
            val dynamicFallbacks = ArrayList<SourceSite>()

            val scrapeFutures = rankedSources.map { site ->
                pool.submit(Callable {
                    if (cancelled.get()) return@Callable SiteScrapeResult(site.url)
                    if (LocalSiteScraper.isSports4u(site.url)) {
                        val m = try {
                            LocalSiteScraper.searchSports4u(http, site.url, keywords, site.name)
                        } catch (e: Exception) {
                            return@Callable SiteScrapeResult(site.url, error = e.message ?: "Sports4U failed")
                        }
                        return@Callable SiteScrapeResult(site.url, matches = m)
                    }
                    val staticRes = LocalSiteScraper.fetchAndScrapeSite(http, site, keywords)
                    if (staticRes.matches.isNotEmpty()) return@Callable staticRes
                    if (staticRes.jsonCatalogEndpoint.isNotBlank()) {
                        val catalog = try {
                            LocalSiteScraper.searchJsonStreamCatalog(http, site.url, staticRes.jsonCatalogEndpoint, keywords, site.name)
                        } catch (_: Exception) {
                            emptyList()
                        }
                        if (catalog.isNotEmpty()) return@Callable staticRes.copy(matches = catalog)
                    }
                    staticRes
                })
            }

            for ((idx, future) in scrapeFutures.withIndex()) {
                if (cancelled.get()) return StreamResolution(ArrayList(), "Cancelled")
                val site = rankedSources[idx]
                val res = try { future.get() } catch (e: Exception) { SiteScrapeResult(site.url, error = e.message ?: "Failed") }
                if (res.detectedGate != null) siteErrors.add("${site.name}: ${res.detectedGate}")
                else if (res.blockedRedirect != null) siteErrors.add("${site.name}: ${res.blockedRedirect}")
                else if (res.error.isNotBlank()) siteErrors.add("${site.name}: ${res.error}")
                allMatches.addAll(res.matches)
                if (res.matches.isEmpty() && res.detectedGate == null && res.dynamicShell) {
                    dynamicFallbacks.add(site)
                }
            }

            if (allMatches.isEmpty() && dynamicFallbacks.isNotEmpty() && !cancelled.get()) {
                onProgress("Checking ${dynamicFallbacks.size} dynamic site(s)\u2026")
                for (site in dynamicFallbacks.take(4)) {
                    if (cancelled.get()) return StreamResolution(ArrayList(), "Cancelled")
                    val dyn = WebViewStreamExtractor.scrapeSite(context, site, keywords, cancelled)
                    allMatches.addAll(dyn)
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
                perSiteCount[p.siteName] = count + 1
                if (matchedPages.size >= maxOf(6, rankedSources.size * 2)) break
            }

            if (matchedPages.isEmpty()) {
                val err = if (siteErrors.isNotEmpty()) siteErrors[0] else "No matching streams found on ${rankedSources.size} site(s)."
                return StreamResolution(ArrayList(), err)
            }

            onProgress("Extracting iframe sources from ${matchedPages.size} match link(s)\u2026")
            val assembled = ArrayList<EmbedTarget>()
            val seenEmbeds = HashSet<String>()

            val extractFutures = matchedPages.map { page ->
                pool.submit(Callable {
                    if (cancelled.get()) return@Callable emptyList<EmbedTarget>()
                    if (page.embedUrl.isNotBlank()) {
                        return@Callable listOf(
                            EmbedTarget(page.url, page.embedUrl, page.url, page.title, page.siteName, page.sourceUrl)
                        )
                    }
                    val staticExt = LocalIframeExtractor.fetchAndExtract(http, page.url, page.sourceUrl)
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
                        val wvCands = WebViewStreamExtractor.extractIframes(context, page.url, page.sourceUrl, cancelled)
                        for (c in wvCands) {
                            out.add(EmbedTarget(page.url, c.url, page.url, "${page.title} (${c.hostname})", page.siteName, page.sourceUrl))
                        }
                    }
                    out
                })
            }

            for (future in extractFutures) {
                if (cancelled.get()) return StreamResolution(ArrayList(), "Cancelled")
                val list = try { future.get() } catch (_: Exception) { emptyList() }
                for (t in list) {
                    if (seenEmbeds.add(t.embedUrl)) assembled.add(t)
                }
            }

            if (assembled.isEmpty()) {
                return StreamResolution(ArrayList(), "Found ${matchedPages.size} match link(s), but none exposed a player.")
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
                if (cancelled.get()) return StreamResolution(ArrayList(), "Cancelled")
                try {
                    val item = f.get()
                    if (item.probe.ok && (item.probe.manifestUrl.isNotBlank() || item.probe.embedUrl.isNotBlank())) {
                        probed.add(item)
                    }
                } catch (_: Exception) {
                }
            }

            if (probed.isEmpty()) {
                return StreamResolution(ArrayList(), "Matched players did not expose a playable stream or iframe.")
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
            return StreamResolution(candidates)
        } finally {
            pool.shutdownNow()
        }
    }
}
