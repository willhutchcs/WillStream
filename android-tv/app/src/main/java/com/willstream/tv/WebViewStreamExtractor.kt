package com.willstream.tv

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.Message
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
    val elapsedMs: Long = 0L
)

object WebViewStreamExtractor {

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
        cancelled: AtomicBoolean
    ): List<MatchedPage> {
        if (!acquireSlot(cancelled)) return emptyList()
        val wvRef = AtomicReference<WebView?>(null)
        val initialHost = try { URI(site.url).host?.lowercase().orEmpty() } catch (_: Exception) { "" }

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
            if (!readyLatch.await(3000L, TimeUnit.MILLISECONDS)) return emptyList()

            val domScript = """
                (function() {
                  var html = document.documentElement ? document.documentElement.outerHTML : '';
                  var links = [];
                  var anchors = document.querySelectorAll('a[href]');
                  for (var i = 0; i < anchors.length && i < 400; i++) {
                    var a = anchors[i];
                    var href = a.getAttribute('href') || '';
                    if (!href) continue;
                    var p = a.closest('div,li,tr,article');
                    var ct = p ? (p.innerText || p.textContent || '') : '';
                    links.push({
                      href: href,
                      text: a.innerText || a.textContent || '',
                      containerText: ct.slice(0, 320),
                      title: a.getAttribute('title') || a.getAttribute('aria-label') || ''
                    });
                  }
                  return JSON.stringify({ url: location.href, htmlSample: html.slice(0, 45000), rawLinks: links });
                })()
            """.trimIndent()

            for (attempt in 0 until 9) {
                if (cancelled.get()) return emptyList()
                Thread.sleep(450L)
                val wv = wvRef.get() ?: break
                val raw = evalJsSync(wv, domScript) ?: continue
                try {
                    val obj = JSONObject(raw)
                    val htmlSample = obj.optString("htmlSample", "")
                    if (LocalIframeExtractor.detectAntiBotGate(htmlSample) != null) return emptyList()
                    val pageUrl = obj.optString("url", site.url)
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
                    val ranked = LocalSiteScraper.rankMatchedLinks(rawLinks, pageUrl, keywords, site.name)
                    if (ranked.isNotEmpty()) return ranked
                } catch (_: Exception) {
                }
            }
            return emptyList()
        } catch (_: Exception) {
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
        cancelled: AtomicBoolean
    ): List<ExtractedIframe> {
        if (!acquireSlot(cancelled)) return emptyList()
        val wvRef = AtomicReference<WebView?>(null)
        val initialHost = try { URI(pageUrl).host?.lowercase().orEmpty() } catch (_: Exception) { "" }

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
                            if (LocalAdBlocker.isBlocked(url) || !LocalAdBlocker.isSameSiteFamily(host, initialHost)) return true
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
            if (!readyLatch.await(3000L, TimeUnit.MILLISECONDS)) return emptyList()

            val inspectJs = """
                (function() {
                  var html = document.documentElement ? document.documentElement.outerHTML : '';
                  var frames = [];
                  var list = document.querySelectorAll('iframe');
                  for (var i = 0; i < list.length; i++) {
                    var f = list[i];
                    var src = f.getAttribute('src') || f.getAttribute('data-src') || f.getAttribute('data-embed') || '';
                    if (src) frames.push({ src: src, title: f.title || '' });
                  }
                  return JSON.stringify({ url: location.href, html: html.slice(0, 60000), frames: frames });
                })()
            """.trimIndent()

            for (attempt in 0 until 8) {
                if (cancelled.get()) return emptyList()
                Thread.sleep(450L)
                val wv = wvRef.get() ?: break
                val raw = evalJsSync(wv, inspectJs) ?: continue
                try {
                    val obj = JSONObject(raw)
                    val html = obj.optString("html", "")
                    val currentUrl = obj.optString("url", pageUrl)
                    val parsed = LocalIframeExtractor.extractFromHtml(html, currentUrl)
                    if (parsed.detectedGate != null) return emptyList()
                    if (parsed.candidates.isNotEmpty()) return parsed.candidates
                    if (parsed.playerLinks.isNotEmpty()) return parsed.playerLinks
                    if (parsed.directPlayer) {
                        val host = try { URI(currentUrl).host?.lowercase().orEmpty() } catch (_: Exception) { "stream" }
                        return listOf(ExtractedIframe(currentUrl, host, host, 50))
                    }
                } catch (_: Exception) {
                }
            }
            return emptyList()
        } catch (_: Exception) {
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
                    elapsedMs = System.currentTimeMillis() - started
                )
            }

            return EmbedProbeResult(
                ok = false,
                kind = "no-stream",
                error = "No playable iframe or HLS/DASH stream detected.",
                elapsedMs = System.currentTimeMillis() - started
            )
        } catch (e: Exception) {
            return EmbedProbeResult(ok = false, kind = "probe-error", error = e.message ?: "Probe failed", elapsedMs = System.currentTimeMillis() - started)
        } finally {
            destroyWebView(wvRef)
            webViewSlots.release()
        }
    }
}
