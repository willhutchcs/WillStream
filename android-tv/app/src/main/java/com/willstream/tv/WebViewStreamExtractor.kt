package com.willstream.tv

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.util.Log
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import okhttp3.OkHttpClient
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.ByteArrayInputStream
import java.net.URI
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

data class EmbedProbeResult(
    val ok: Boolean,
    val bitrateBps: Long = 0L,
    val width: Int = 0,
    val height: Int = 0,
    val kind: String = "no-stream",
    val manifestUrl: String = "",
    val embedUrl: String = "",
    val referer: String = "",
    val origin: String = "",
    val userAgent: String = "",
    val error: String = "",
    val elapsedMs: Long = 0L,
    val debugNote: String = ""
)

object WebViewStreamExtractor {

    private const val DIAG_TAG = "WillStreamDiag"

    private const val DESKTOP_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"

    // Limit concurrent headless WebViews so Fire TV Sticks do not run out of RAM.
    private val webViewSlots = Semaphore(2, true)
    private val mainHandler = Handler(Looper.getMainLooper())

    private val MANIFEST_URL_REGEX = Regex(
        """(?:\.m3u8|\.mpd|/m3u8|/manifest(?:[/?#.]|$)|master\.m3u8|playlist\.m3u8|chunklist|format=m3u8|type=m3u8|/hls/|\.isml/manifest)""",
        RegexOption.IGNORE_CASE
    )
    private val STATIC_ASSET_REGEX = Regex("""\.(?:js|css|png|jpg|jpeg|gif|webp|svg|woff2?|ttf|ico)(?:\?|$)""", RegexOption.IGNORE_CASE)

    private fun emptyBlockedResponse(): WebResourceResponse =
        WebResourceResponse("text/plain", "utf-8", 200, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))

    private fun originOf(url: String): String = try {
        val u = URI(url)
        if (u.scheme != null && u.host != null) {
            if (u.port > 0) "${u.scheme}://${u.host}:${u.port}" else "${u.scheme}://${u.host}"
        } else ""
    } catch (_: Exception) {
        ""
    }

    private fun evalJsSync(webView: WebView, script: String, timeoutMs: Long = 1500L): String? {
        val ref = AtomicReference<String?>(null)
        val latch = CountDownLatch(1)
        mainHandler.post {
            try {
                webView.evaluateJavascript(script) { value ->
                    ref.set(value)
                    latch.countDown()
                }
            } catch (_: Exception) {
                latch.countDown()
            }
        }
        latch.await(timeoutMs, TimeUnit.MILLISECONDS)
        val raw = ref.get() ?: return null
        if (raw == "null") return null
        return try {
            when (val parsed = JSONTokener(raw).nextValue()) {
                is String -> parsed
                is JSONObject -> parsed.toString()
                else -> raw
            }
        } catch (_: Exception) {
            raw
        }
    }

    private fun destroyWebView(webViewRef: AtomicReference<WebView?>) {
        val latch = CountDownLatch(1)
        mainHandler.post {
            val wv = webViewRef.getAndSet(null)
            if (wv != null) {
                try {
                    wv.stopLoading()
                    wv.loadUrl("about:blank")
                    wv.removeAllViews()
                    wv.destroy()
                } catch (_: Exception) {
                }
            }
            latch.countDown()
        }
        latch.await(1500L, TimeUnit.MILLISECONDS)
    }

    private fun acquireSlot(cancelled: AtomicBoolean): Boolean {
        while (!cancelled.get()) {
            if (webViewSlots.tryAcquire(250, TimeUnit.MILLISECONDS)) return true
        }
        return false
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun scrapeSite(
        context: Context,
        site: SourceSite,
        keywords: List<String>,
        cancelled: AtomicBoolean,
        onDebug: ((JSONObject) -> Unit)? = null
    ): List<MatchedPage> {
        val dbg = JSONObject().put("site", site.name).put("url", site.url)
        if (!acquireSlot(cancelled)) {
            onDebug?.invoke(dbg.put("error", "cancelled-before-slot"))
            return emptyList()
        }
        val wvRef = AtomicReference<WebView?>(null)
        val initialHost = try { URI(site.url).host?.lowercase().orEmpty() } catch (_: Exception) { "" }
        val blockedNavs = CopyOnWriteArrayList<String>()
        var lastUrl = site.url
        var lastHtmlLen = 0
        var lastAnchorCount = 0
        var lastSafeCount = 0
        var lastUnmatched: List<String> = emptyList()
        var lastPreview = ""
        var lastGate: String? = null

        try {
            val readyLatch = CountDownLatch(1)
            mainHandler.post {
                val wv = WebView(context.applicationContext).apply {
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.userAgentString = DESKTOP_UA
                    settings.loadsImagesAutomatically = false
                    settings.blockNetworkImage = true
                    settings.setSupportMultipleWindows(true)
                }
                wv.webChromeClient = object : WebChromeClient() {
                    override fun onCreateWindow(view: WebView?, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message?): Boolean = false
                }
                wv.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                        val url = request?.url?.toString().orEmpty()
                        if (request?.isForMainFrame == true) {
                            val host = try { URI(url).host?.lowercase().orEmpty() } catch (_: Exception) { "" }
                            if (LocalAdBlocker.isBlocked(url) || !LocalAdBlocker.isSameSiteFamily(host, initialHost)) {
                                if (blockedNavs.size < 8) blockedNavs.add(url.take(120))
                                return true
                            }
                        }
                        return LocalAdBlocker.isBlocked(url)
                    }

                    override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                        val url = request?.url?.toString().orEmpty()
                        return if (LocalAdBlocker.isBlocked(url)) emptyBlockedResponse() else null
                    }
                }
                wv.loadUrl(site.url)
                wvRef.set(wv)
                readyLatch.countDown()
            }
            if (!readyLatch.await(3000L, TimeUnit.MILLISECONDS)) {
                onDebug?.invoke(dbg.put("error", "webview-init-timeout"))
                return emptyList()
            }

            val domScript = """
                (function() {
                  var html = document.documentElement ? document.documentElement.outerHTML : '';
                  var links = [];
                  var anchors = document.querySelectorAll('a[href], [data-href], [data-url]');
                  for (var i = 0; i < anchors.length && i < 400; i++) {
                    var a = anchors[i];
                    var href = a.getAttribute('href') || a.getAttribute('data-href') || a.getAttribute('data-url') || '';
                    if (!href) continue;
                    var p = a.closest('div,li,tr,article,section');
                    var ct = p ? (p.innerText || p.textContent || '') : '';
                    links.push({
                      href: href,
                      text: a.innerText || a.textContent || '',
                      containerText: ct.slice(0, 320),
                      title: a.getAttribute('title') || a.getAttribute('aria-label') || ''
                    });
                  }
                  return JSON.stringify({ url: location.href, htmlLength: html.length, htmlSample: html.slice(0, 45000), rawLinks: links });
                })()
            """.trimIndent()

            for (attempt in 0 until 10) {
                if (cancelled.get()) {
                    onDebug?.invoke(dbg.put("error", "cancelled"))
                    return emptyList()
                }
                Thread.sleep(450L)
                val wv = wvRef.get() ?: break
                val raw = evalJsSync(wv, domScript) ?: continue
                try {
                    val obj = JSONObject(raw)
                    val htmlSample = obj.optString("htmlSample", "")
                    lastHtmlLen = obj.optInt("htmlLength", htmlSample.length)
                    lastUrl = obj.optString("url", site.url)
                    lastGate = LocalIframeExtractor.detectAntiBotGate(htmlSample)
                    if (lastGate != null) {
                        Log.w(DIAG_TAG, "wv.scrapeSite ${site.name} ($lastUrl) gate=$lastGate")
                        onDebug?.invoke(dbg.put("finalUrl", lastUrl).put("htmlLength", lastHtmlLen).put("gate", lastGate))
                        return emptyList()
                    }
                    val arr = obj.optJSONArray("rawLinks") ?: JSONArray()
                    val rawLinks = ArrayList<RawLink>(arr.length())
                    for (i in 0 until arr.length()) {
                        val item = arr.optJSONObject(i) ?: continue
                        rawLinks.add(
                            RawLink(
                                href = item.optString("href", ""),
                                text = item.optString("text", ""),
                                containerText = item.optString("containerText", ""),
                                title = item.optString("title", "")
                            )
                        )
                    }
                    val summary = LocalSiteScraper.rankMatchedLinksDetailed(rawLinks, lastUrl, keywords, site.name)
                    lastAnchorCount = summary.rawAnchorsCount
                    lastSafeCount = summary.safeAnchorsCount
                    lastUnmatched = summary.unmatchedSamples
                    lastPreview = LocalSiteScraper.compactPreview(htmlSample, 350)
                    if (summary.matches.isNotEmpty()) {
                        Log.i(DIAG_TAG, "wv.scrapeSite ${site.name} ($lastUrl) attempt=$attempt anchors=$lastAnchorCount matches=${summary.matches.size}")
                        onDebug?.invoke(
                            dbg.put("finalUrl", lastUrl)
                                .put("attempt", attempt)
                                .put("htmlLength", lastHtmlLen)
                                .put("rawAnchors", lastAnchorCount)
                                .put("safeAnchors", lastSafeCount)
                                .put("matches", summary.matches.size)
                        )
                        return summary.matches
                    }
                } catch (_: Exception) {
                }
            }
            Log.i(DIAG_TAG, "wv.scrapeSite ${site.name} ($lastUrl) no-match htmlLen=$lastHtmlLen rawAnchors=$lastAnchorCount safeAnchors=$lastSafeCount")
            dbg.put("finalUrl", lastUrl)
                .put("htmlLength", lastHtmlLen)
                .put("rawAnchors", lastAnchorCount)
                .put("safeAnchors", lastSafeCount)
                .put("matches", 0)
            if (blockedNavs.isNotEmpty()) dbg.put("blockedNavs", JSONArray(blockedNavs.toList()))
            if (lastUnmatched.isNotEmpty()) dbg.put("unmatchedSamples", JSONArray(lastUnmatched.take(8)))
            if (lastPreview.isNotBlank()) dbg.put("htmlPreview", lastPreview)
            onDebug?.invoke(dbg)
            return emptyList()
        } catch (e: Exception) {
            Log.w(DIAG_TAG, "wv.scrapeSite ${site.name} exception: ${e.message}")
            onDebug?.invoke(dbg.put("error", e.message ?: "scrape-exception"))
            return emptyList()
        } finally {
            destroyWebView(wvRef)
            webViewSlots.release()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun extractIframes(
        context: Context,
        pageUrl: String,
        referer: String,
        cancelled: AtomicBoolean,
        onDebug: ((JSONObject) -> Unit)? = null
    ): List<ExtractedIframe> {
        val dbg = JSONObject().put("pageUrl", pageUrl)
        if (!acquireSlot(cancelled)) {
            onDebug?.invoke(dbg.put("error", "cancelled-before-slot"))
            return emptyList()
        }
        val wvRef = AtomicReference<WebView?>(null)
        val initialHost = try { URI(pageUrl).host?.lowercase().orEmpty() } catch (_: Exception) { "" }
        val blockedNavs = CopyOnWriteArrayList<String>()
        var lastUrl = pageUrl
        var lastHtmlLen = 0
        var lastDomFramesCount = 0
        var lastPreview = ""

        try {
            val readyLatch = CountDownLatch(1)
            mainHandler.post {
                val wv = WebView(context.applicationContext).apply {
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.userAgentString = DESKTOP_UA
                    settings.loadsImagesAutomatically = false
                    settings.blockNetworkImage = true
                    settings.setSupportMultipleWindows(true)
                }
                wv.webChromeClient = object : WebChromeClient() {
                    override fun onCreateWindow(view: WebView?, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message?): Boolean = false
                }
                wv.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                        val url = request?.url?.toString().orEmpty()
                        if (request?.isForMainFrame == true) {
                            val host = try { URI(url).host?.lowercase().orEmpty() } catch (_: Exception) { "" }
                            if (LocalAdBlocker.isBlocked(url) || !LocalAdBlocker.isSameSiteFamily(host, initialHost)) {
                                if (blockedNavs.size < 8) blockedNavs.add(url.take(120))
                                return true
                            }
                        }
                        return LocalAdBlocker.isBlocked(url)
                    }

                    override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                        val url = request?.url?.toString().orEmpty()
                        return if (LocalAdBlocker.isBlocked(url)) emptyBlockedResponse() else null
                    }
                }
                val headers = if (referer.isNotBlank()) mapOf("Referer" to referer) else emptyMap()
                wv.loadUrl(pageUrl, headers)
                wvRef.set(wv)
                readyLatch.countDown()
            }
            if (!readyLatch.await(3000L, TimeUnit.MILLISECONDS)) {
                onDebug?.invoke(dbg.put("error", "webview-init-timeout"))
                return emptyList()
            }

            val inspectJs = """
                (function() {
                  var html = document.documentElement ? document.documentElement.outerHTML : '';
                  var frames = [];
                  var list = document.querySelectorAll('iframe');
                  for (var i = 0; i < list.length; i++) {
                    var f = list[i];
                    var src = f.src || f.getAttribute('src') || f.getAttribute('data-src') || f.getAttribute('data-embed') || '';
                    if (src) frames.push({ src: src, title: f.title || '' });
                  }
                  return JSON.stringify({ url: location.href, htmlLength: html.length, html: html.slice(0, 60000), frames: frames });
                })()
            """.trimIndent()

            for (attempt in 0 until 8) {
                if (cancelled.get()) {
                    onDebug?.invoke(dbg.put("error", "cancelled"))
                    return emptyList()
                }
                Thread.sleep(450L)
                val wv = wvRef.get() ?: break
                val raw = evalJsSync(wv, inspectJs) ?: continue
                try {
                    val obj = JSONObject(raw)
                    val html = obj.optString("html", "")
                    lastHtmlLen = obj.optInt("htmlLength", html.length)
                    lastUrl = obj.optString("url", pageUrl)
                    val framesArr = obj.optJSONArray("frames") ?: JSONArray()
                    lastDomFramesCount = framesArr.length()
                    lastPreview = LocalSiteScraper.compactPreview(html, 350)

                    val parsed = LocalIframeExtractor.extractFromHtml(html, lastUrl)
                    if (parsed.detectedGate != null) {
                        Log.w(DIAG_TAG, "wv.extractIframes $lastUrl gate=${parsed.detectedGate}")
                        onDebug?.invoke(dbg.put("finalUrl", lastUrl).put("htmlLength", lastHtmlLen).put("gate", parsed.detectedGate))
                        return emptyList()
                    }
                    if (parsed.candidates.isNotEmpty()) {
                        Log.i(DIAG_TAG, "wv.extractIframes $lastUrl attempt=$attempt candidates=${parsed.candidates.size}")
                        onDebug?.invoke(dbg.put("finalUrl", lastUrl).put("attempt", attempt).put("htmlLength", lastHtmlLen).put("candidates", parsed.candidates.size))
                        return parsed.candidates
                    }
                    // Also check live DOM iframe `src` properties directly if HTML parsing missed them
                    val domCandidates = ArrayList<ExtractedIframe>()
                    for (i in 0 until framesArr.length()) {
                        val fObj = framesArr.optJSONObject(i) ?: continue
                        val rawSrc = fObj.optString("src", "")
                        val resolved = LocalIframeExtractor.resolveIframeUrl(rawSrc, lastUrl) ?: continue
                        val host = try { URI(resolved).host?.lowercase().orEmpty() } catch (_: Exception) { "" }
                        if (host.isBlank() || LocalAdBlocker.isBlocked(resolved)) continue
                        domCandidates.add(ExtractedIframe(resolved, host, fObj.optString("title", "").ifBlank { host }, 20))
                    }
                    if (domCandidates.isNotEmpty()) {
                        Log.i(DIAG_TAG, "wv.extractIframes $lastUrl attempt=$attempt domFrames=${domCandidates.size}")
                        onDebug?.invoke(dbg.put("finalUrl", lastUrl).put("attempt", attempt).put("htmlLength", lastHtmlLen).put("domFrames", domCandidates.size))
                        return domCandidates
                    }
                    if (parsed.playerLinks.isNotEmpty()) {
                        Log.i(DIAG_TAG, "wv.extractIframes $lastUrl attempt=$attempt playerLinks=${parsed.playerLinks.size}")
                        onDebug?.invoke(dbg.put("finalUrl", lastUrl).put("attempt", attempt).put("htmlLength", lastHtmlLen).put("playerLinks", parsed.playerLinks.size))
                        return parsed.playerLinks
                    }
                    if (parsed.directPlayer) {
                        val host = try { URI(lastUrl).host?.lowercase().orEmpty() } catch (_: Exception) { "stream" }
                        Log.i(DIAG_TAG, "wv.extractIframes $lastUrl attempt=$attempt directPlayer=true")
                        onDebug?.invoke(dbg.put("finalUrl", lastUrl).put("attempt", attempt).put("htmlLength", lastHtmlLen).put("directPlayer", true))
                        return listOf(ExtractedIframe(lastUrl, host, host, 50))
                    }
                } catch (_: Exception) {
                }
            }
            Log.i(DIAG_TAG, "wv.extractIframes $lastUrl none found (htmlLen=$lastHtmlLen domFrames=$lastDomFramesCount)")
            dbg.put("finalUrl", lastUrl)
                .put("htmlLength", lastHtmlLen)
                .put("domFrames", lastDomFramesCount)
                .put("candidates", 0)
            if (blockedNavs.isNotEmpty()) dbg.put("blockedNavs", JSONArray(blockedNavs.toList()))
            if (lastPreview.isNotBlank()) dbg.put("htmlPreview", lastPreview)
            onDebug?.invoke(dbg)
            return emptyList()
        } catch (e: Exception) {
            Log.w(DIAG_TAG, "wv.extractIframes $pageUrl exception: ${e.message}")
            onDebug?.invoke(dbg.put("error", e.message ?: "extract-exception"))
            return emptyList()
        } finally {
            destroyWebView(wvRef)
            webViewSlots.release()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun probeEmbed(
        context: Context,
        http: OkHttpClient,
        embedUrl: String,
        referer: String,
        cancelled: AtomicBoolean
    ): EmbedProbeResult {
        val started = System.currentTimeMillis()
        if (!acquireSlot(cancelled)) {
            return EmbedProbeResult(ok = false, kind = "cancelled", error = "Cancelled")
        }

        val wvRef = AtomicReference<WebView?>(null)
        val initialHost = try { URI(embedUrl).host?.lowercase().orEmpty() } catch (_: Exception) { "" }
        val capturedManifests = CopyOnWriteArrayList<String>()
        val manifestHeaders = ConcurrentHashMap<String, Pair<String, String>>()
        val seenManifests = ConcurrentHashMap.newKeySet<String>()
        val manifestFoundLatch = CountDownLatch(1)

        try {
            val readyLatch = CountDownLatch(1)
            mainHandler.post {
                val wv = WebView(context.applicationContext).apply {
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.mediaPlaybackRequiresUserGesture = false
                    settings.userAgentString = DESKTOP_UA
                    settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                    settings.setSupportMultipleWindows(true)
                }
                wv.webChromeClient = object : WebChromeClient() {
                    override fun onCreateWindow(view: WebView?, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message?): Boolean = false
                }
                wv.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                        val url = request?.url?.toString().orEmpty()
                        if (request?.isForMainFrame == true) {
                            val host = try { URI(url).host?.lowercase().orEmpty() } catch (_: Exception) { "" }
                            if (LocalAdBlocker.isBlocked(url) || !LocalAdBlocker.isSameSiteFamily(host, initialHost)) return true
                        }
                        return LocalAdBlocker.isBlocked(url)
                    }

                    override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                        val url = request?.url?.toString().orEmpty()
                        if (url.isBlank()) return null
                        if (LocalAdBlocker.isBlocked(url)) return emptyBlockedResponse()
                        if (!STATIC_ASSET_REGEX.containsMatchIn(url) && MANIFEST_URL_REGEX.containsMatchIn(url)) {
                            if (seenManifests.add(url)) {
                                val hdrs = request?.requestHeaders ?: emptyMap()
                                val ref = hdrs["Referer"] ?: hdrs["referer"] ?: embedUrl
                                val orig = hdrs["Origin"] ?: hdrs["origin"] ?: originOf(embedUrl)
                                manifestHeaders[url] = Pair(ref, orig)
                                capturedManifests.add(url)
                                manifestFoundLatch.countDown()
                            }
                        }
                        return null
                    }
                }
                val headers = if (referer.isNotBlank()) mapOf("Referer" to referer) else emptyMap()
                wv.loadUrl(embedUrl, headers)
                wvRef.set(wv)
                readyLatch.countDown()
            }
            if (!readyLatch.await(3000L, TimeUnit.MILLISECONDS)) {
                return EmbedProbeResult(ok = false, kind = "timeout", error = "WebView init timeout", elapsedMs = System.currentTimeMillis() - started)
            }

            val autoPlayAndInspectJs = """
                (function() {
                  try { window.open = function() { return null; }; } catch(e) {}
                  var vids = document.querySelectorAll('video');
                  var iframes = document.querySelectorAll('iframe');
                  var videoSrc = '';
                  var vw = 0, vh = 0;
                  for (var i = 0; i < vids.length; i++) {
                    var v = vids[i];
                    try { v.muted = true; if (v.paused) v.play().catch(function(){}); } catch(e) {}
                    if (!videoSrc) videoSrc = v.currentSrc || v.src || '';
                    if (v.videoWidth > vw) { vw = v.videoWidth; vh = v.videoHeight; }
                  }
                  if (!videoSrc || vids.length === 0 || (vids[0] && vids[0].paused)) {
                    var btns = document.querySelectorAll('button,[role=button],.vjs-big-play-button,.plyr__control,.play-btn');
                    for (var j = 0; j < btns.length && j < 6; j++) {
                      var b = btns[j];
                      if (b && typeof b.click === 'function') { try { b.click(); } catch(e) {} }
                    }
                  }
                  return JSON.stringify({ videoSrc: videoSrc, width: vw, height: vh, hasPlayerDom: (vids.length > 0 || iframes.length > 0) });
                })()
            """.trimIndent()

            val triedManifests = HashSet<String>()
            val manifestFailures = ArrayList<String>()
            var bestProbe: ManifestProbeResult? = null
            var bestRef = embedUrl
            var bestOrig = originOf(embedUrl)
            var embedHasPlayerDom = false
            var observedWidth = 0
            var observedHeight = 0

            for (attempt in 0 until 10) {
                if (cancelled.get()) {
                    return EmbedProbeResult(ok = false, kind = "cancelled", error = "Cancelled", elapsedMs = System.currentTimeMillis() - started)
                }
                manifestFoundLatch.await(450L, TimeUnit.MILLISECONDS)
                val wv = wvRef.get()
                if (wv != null) {
                    val domRaw = evalJsSync(wv, autoPlayAndInspectJs)
                    if (domRaw != null) {
                        try {
                            val obj = JSONObject(domRaw)
                            if (obj.optBoolean("hasPlayerDom", false)) embedHasPlayerDom = true
                            val w = obj.optInt("width", 0)
                            val h = obj.optInt("height", 0)
                            if (w > observedWidth) { observedWidth = w; observedHeight = h }
                            val videoSrc = obj.optString("videoSrc", "")
                            if (videoSrc.startsWith("http", true) && !videoSrc.startsWith("blob:", true) &&
                                MANIFEST_URL_REGEX.containsMatchIn(videoSrc) && seenManifests.add(videoSrc)
                            ) {
                                manifestHeaders[videoSrc] = Pair(embedUrl, originOf(embedUrl))
                                capturedManifests.add(videoSrc)
                            }
                        } catch (_: Exception) {
                        }
                    }
                }

                for (mUrl in capturedManifests) {
                    if (!triedManifests.add(mUrl)) continue
                    if (cancelled.get()) break
                    val pair = manifestHeaders[mUrl] ?: Pair(embedUrl, originOf(embedUrl))
                    val measured = LocalBitrateProbe.measureManifestBitrate(
                        baseClient = http,
                        manifestUrl = mUrl,
                        referer = pair.first,
                        origin = pair.second,
                        userAgent = DESKTOP_UA,
                        timeoutMs = 3500L
                    )
                    if (measured.ok && (bestProbe == null || measured.bitrateBps > bestProbe.bitrateBps)) {
                        bestProbe = measured
                        bestRef = pair.first
                        bestOrig = pair.second
                    } else if (!measured.ok && manifestFailures.size < 6) {
                        manifestFailures.add("${mUrl.take(90)} => ${measured.error}")
                    }
                }

                if (bestProbe != null && bestProbe.bitrateBps > 0L) {
                    return EmbedProbeResult(
                        ok = true,
                        bitrateBps = bestProbe.bitrateBps,
                        width = if (bestProbe.width > 0) bestProbe.width else observedWidth,
                        height = if (bestProbe.height > 0) bestProbe.height else observedHeight,
                        kind = bestProbe.kind,
                        manifestUrl = bestProbe.manifestUrl,
                        embedUrl = embedUrl,
                        referer = bestRef,
                        origin = bestOrig,
                        userAgent = DESKTOP_UA,
                        elapsedMs = System.currentTimeMillis() - started
                    )
                }
            }

            if (bestProbe != null) {
                return EmbedProbeResult(
                    ok = true,
                    bitrateBps = bestProbe.bitrateBps,
                    width = if (bestProbe.width > 0) bestProbe.width else observedWidth,
                    height = if (bestProbe.height > 0) bestProbe.height else observedHeight,
                    kind = bestProbe.kind,
                    manifestUrl = bestProbe.manifestUrl,
                    embedUrl = embedUrl,
                    referer = bestRef,
                    origin = bestOrig,
                    userAgent = DESKTOP_UA,
                    elapsedMs = System.currentTimeMillis() - started
                )
            }

            if (embedHasPlayerDom) {
                val note = "manifestsSeen=${capturedManifests.size} failures=${manifestFailures.size}"
                Log.i(DIAG_TAG, "probeEmbed $embedUrl -> embed-iframe ($note)")
                return EmbedProbeResult(
                    ok = true,
                    bitrateBps = 0L,
                    width = observedWidth,
                    height = observedHeight,
                    kind = "embed-iframe",
                    manifestUrl = "",
                    embedUrl = embedUrl,
                    referer = referer.ifBlank { embedUrl },
                    origin = originOf(referer.ifBlank { embedUrl }),
                    userAgent = DESKTOP_UA,
                    elapsedMs = System.currentTimeMillis() - started,
                    debugNote = note
                )
            }

            val note = "manifestsSeen=${capturedManifests.size}; failures=${manifestFailures.joinToString(" | ")}"
            Log.w(DIAG_TAG, "probeEmbed $embedUrl -> no-stream ($note)")
            return EmbedProbeResult(
                ok = false,
                kind = "no-stream",
                error = "No playable iframe or HLS/DASH stream detected.",
                elapsedMs = System.currentTimeMillis() - started,
                debugNote = note
            )
        } catch (e: Exception) {
            return EmbedProbeResult(ok = false, kind = "probe-error", error = e.message ?: "Probe failed", elapsedMs = System.currentTimeMillis() - started)
        } finally {
            destroyWebView(wvRef)
            webViewSlots.release()
        }
    }
}
