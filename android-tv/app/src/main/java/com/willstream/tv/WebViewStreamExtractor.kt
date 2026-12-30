package com.willstream.tv

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.net.http.SslError
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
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

    const val DESKTOP_UA =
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

    fun buildDocumentStartOriginRules(url: String): Set<String> {
        val out = LinkedHashSet<String>()
        try {
            val u = URI(url)
            val host = u.host?.lowercase()?.trim().orEmpty()
            if (host.isNotEmpty()) {
                val portSuffix = if (u.port > 0) ":${u.port}" else ""
                out.add("https://$host$portSuffix")
                out.add("https://*.$host$portSuffix")
                out.add("http://$host$portSuffix")
                out.add("http://*.$host$portSuffix")
                val parts = host.split('.')
                if (parts.size > 2) {
                    val apex = parts.takeLast(2).joinToString(".")
                    out.add("https://$apex")
                    out.add("https://*.$apex")
                    out.add("http://$apex")
                    out.add("http://*.$apex")
                }
            }
        } catch (_: Exception) {
        }
        return out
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
        val cleanPageUrl = LocalSiteScraper.unescapeJsonUrl(pageUrl)
        val cleanReferer = LocalSiteScraper.unescapeJsonUrl(referer)
        val dbg = JSONObject().put("pageUrl", cleanPageUrl)
        if (!acquireSlot(cancelled)) {
            onDebug?.invoke(dbg.put("error", "cancelled-before-slot"))
            return emptyList()
        }
        val wvRef = AtomicReference<WebView?>(null)
        val initialHost = try { URI(cleanPageUrl).host?.lowercase().orEmpty() } catch (_: Exception) { "" }
        val blockedNavs = CopyOnWriteArrayList<String>()
        var lastUrl = cleanPageUrl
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
                val headers = if (cleanReferer.isNotBlank()) mapOf("Referer" to cleanReferer) else emptyMap()
                wv.loadUrl(cleanPageUrl, headers)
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
        val cleanEmbedUrl = LocalSiteScraper.unescapeJsonUrl(embedUrl)
        val cleanReferer = LocalSiteScraper.unescapeJsonUrl(referer)
        val started = System.currentTimeMillis()
        if (!acquireSlot(cancelled)) {
            return EmbedProbeResult(ok = false, kind = "cancelled", error = "Cancelled")
        }

        val wvRef = AtomicReference<WebView?>(null)
        val initialHost = try { URI(cleanEmbedUrl).host?.lowercase().orEmpty() } catch (_: Exception) { "" }
        val capturedManifests = CopyOnWriteArrayList<String>()
        val manifestHeaders = ConcurrentHashMap<String, Pair<String, String>>()
        val seenManifests = ConcurrentHashMap.newKeySet<String>()
        val manifestFoundLatch = CountDownLatch(1)
        val probeErrors = CopyOnWriteArrayList<String>()
        val blockedSubs = CopyOnWriteArrayList<String>()
        val consoleLogs = CopyOnWriteArrayList<String>()
        val pageFinishedFlag = AtomicBoolean(false)
        val docStartShim = """
            (function() {
              try {
                window.__wsRejections = window.__wsRejections || [];
                window.addEventListener('unhandledrejection', function(ev) {
                  try {
                    var r = ev && ev.reason;
                    var msg = (r !== undefined && r !== null)
                      ? ((r.name || '') + ':' + (r.message || String(r)) + ' ' + (r.stack || '').slice(0, 140))
                      : 'empty-rejection';
                    if (window.__wsRejections.length < 6) window.__wsRejections.push(msg);
                  } catch(err) {}
                });
              } catch(e) {}
              try {
                var noop = function() {};
                var fakeWin = {
                  closed: false, close: noop, focus: noop, blur: noop, postMessage: noop,
                  location: { href: 'about:blank', replace: noop, assign: noop },
                  document: { write: noop, writeln: noop, open: noop, close: noop }
                };
                Object.defineProperty(window, 'open', { configurable: true, writable: true, value: function() { return fakeWin; } });
              } catch(e) {}
              try {
                var strip = function(node) {
                  if (!node || !node.querySelectorAll) return;
                  if (node.tagName === 'IFRAME' && node.hasAttribute && node.hasAttribute('sandbox')) {
                    node.removeAttribute('sandbox');
                  }
                  var frms = node.querySelectorAll('iframe[sandbox]');
                  for (var f = 0; f < frms.length; f++) {
                    frms[f].removeAttribute('sandbox');
                    if (frms[f].src) { frms[f].src = frms[f].src; }
                  }
                };
                strip(document);
                if (typeof MutationObserver !== 'undefined' && document.documentElement) {
                  new MutationObserver(function(muts) {
                    for (var i = 0; i < muts.length; i++) {
                      var added = muts[i].addedNodes || [];
                      for (var j = 0; j < added.length; j++) strip(added[j]);
                    }
                  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['sandbox'] });
                }
              } catch(e) {}
            })();
        """.trimIndent()

        try {
            val readyLatch = CountDownLatch(1)
            mainHandler.post {
                val wv = WebView(context.applicationContext).apply {
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.databaseEnabled = true
                    settings.mediaPlaybackRequiresUserGesture = false
                    settings.userAgentString = DESKTOP_UA
                    settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                    settings.setSupportMultipleWindows(true)
                }
                CookieManager.getInstance().setAcceptCookie(true)
                CookieManager.getInstance().setAcceptThirdPartyCookies(wv, true)
                try {
                    val rules = buildDocumentStartOriginRules(cleanEmbedUrl)
                    if (rules.isNotEmpty() && androidx.webkit.WebViewFeature.isFeatureSupported(androidx.webkit.WebViewFeature.DOCUMENT_START_SCRIPT)) {
                        androidx.webkit.WebViewCompat.addDocumentStartJavaScript(wv, docStartShim, rules)
                    }
                } catch (e: Exception) {
                    Log.w(DIAG_TAG, "probeEmbed addDocumentStartJavaScript failed: ${e.message}")
                }
                wv.webChromeClient = object : WebChromeClient() {
                    override fun onCreateWindow(view: WebView?, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message?): Boolean = false
                    override fun onPermissionRequest(request: PermissionRequest?) {
                        val res = request?.resources ?: return
                        val allow = res.filter { it == PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID }.toTypedArray()
                        if (allow.isNotEmpty()) request.grant(allow) else request.deny()
                    }
                    override fun onConsoleMessage(cm: ConsoleMessage?): Boolean {
                        if (cm != null && consoleLogs.size < 8) {
                            consoleLogs.add("${cm.messageLevel()}:${cm.message().take(120)}")
                        }
                        return super.onConsoleMessage(cm)
                    }
                }
                wv.webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView?, url: String?) {
                        pageFinishedFlag.set(true)
                    }

                    override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                        if (request?.isForMainFrame == true && probeErrors.size < 8) {
                            probeErrors.add("net:${error?.errorCode}:${error?.description} (${request.url})")
                        }
                    }

                    override fun onReceivedHttpError(view: WebView?, request: WebResourceRequest?, errorResponse: WebResourceResponse?) {
                        if (request?.isForMainFrame == true && probeErrors.size < 8) {
                            probeErrors.add("http:${errorResponse?.statusCode} (${request.url})")
                        }
                    }

                    override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler?, error: SslError?) {
                        if (probeErrors.size < 8) {
                            probeErrors.add("ssl:${error?.primaryError} (${error?.url})")
                        }
                        handler?.cancel()
                    }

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
                        if (LocalAdBlocker.isBlocked(url)) {
                            if (blockedSubs.size < 8) blockedSubs.add(url.take(100))
                            return emptyBlockedResponse()
                        }
                        if (!STATIC_ASSET_REGEX.containsMatchIn(url) && MANIFEST_URL_REGEX.containsMatchIn(url)) {
                            if (seenManifests.add(url)) {
                                val hdrs = request?.requestHeaders ?: emptyMap()
                                val ref = hdrs["Referer"] ?: hdrs["referer"] ?: cleanEmbedUrl
                                val orig = hdrs["Origin"] ?: hdrs["origin"] ?: originOf(cleanEmbedUrl)
                                manifestHeaders[url] = Pair(ref, orig)
                                capturedManifests.add(url)
                                manifestFoundLatch.countDown()
                            }
                        }
                        return null
                    }
                }
                val headers = if (cleanReferer.isNotBlank()) mapOf("Referer" to cleanReferer) else emptyMap()
                wv.loadUrl(cleanEmbedUrl, headers)
                wvRef.set(wv)
                readyLatch.countDown()
            }
            if (!readyLatch.await(3000L, TimeUnit.MILLISECONDS)) {
                return EmbedProbeResult(ok = false, kind = "timeout", error = "WebView init timeout", elapsedMs = System.currentTimeMillis() - started)
            }

            val autoPlayAndInspectJs = """
                (function() {
                  try {
                    var noop = function() {};
                    var fakeWin = {
                      closed: false, close: noop, focus: noop, blur: noop, postMessage: noop,
                      location: { href: 'about:blank', replace: noop, assign: noop },
                      document: { write: noop, writeln: noop, open: noop, close: noop }
                    };
                    Object.defineProperty(window, 'open', { configurable: true, writable: true, value: function() { return fakeWin; } });
                  } catch(e) {}
                  try {
                    var sfrms = document.querySelectorAll('iframe[sandbox]');
                    for (var sf = 0; sf < sfrms.length; sf++) {
                      sfrms[sf].removeAttribute('sandbox');
                      if (sfrms[sf].src) { sfrms[sf].src = sfrms[sf].src; }
                    }
                  } catch(e) {}
                  if (!window.__wsNetHooked) {
                    window.__wsNetHooked = true;
                    window.__wsNetManifests = [];
                    var pushMan = function(u) {
                      if (!u || typeof u !== 'string') return;
                      if (/^http/i.test(u) && window.__wsNetManifests.indexOf(u) === -1) {
                        window.__wsNetManifests.push(u);
                      }
                    };
                    if (window.fetch) {
                      var origFetch = window.fetch;
                      window.fetch = function(input) {
                        var reqUrl = (typeof input === 'string') ? input : (input && input.url) || '';
                        return origFetch.apply(this, arguments).then(function(resp) {
                          try {
                            var ct = (resp.headers && resp.headers.get('content-type')) || '';
                            if (/mpegurl|dash\+xml/i.test(ct) || /\.m3u8|\.mpd/i.test(resp.url || reqUrl)) {
                              pushMan(resp.url || reqUrl);
                            }
                          } catch(e) {}
                          return resp;
                        });
                      };
                    }
                    if (window.XMLHttpRequest) {
                      var origOpen = XMLHttpRequest.prototype.open;
                      var origSend = XMLHttpRequest.prototype.send;
                      XMLHttpRequest.prototype.open = function(m, u) {
                        this.__wsUrl = u;
                        return origOpen.apply(this, arguments);
                      };
                      XMLHttpRequest.prototype.send = function() {
                        var self = this;
                        self.addEventListener('load', function() {
                          try {
                            var ct = self.getResponseHeader('content-type') || '';
                            var u = self.responseURL || self.__wsUrl || '';
                            if (/mpegurl|dash\+xml/i.test(ct) || /\.m3u8|\.mpd/i.test(u) || (typeof self.responseText === 'string' && self.responseText.indexOf('#EXTM3U') !== -1)) {
                              pushMan(u);
                            }
                          } catch(e) {}
                        });
                        return origSend.apply(this, arguments);
                      };
                    }
                  }
                  var scanDoc = function(doc) {
                    var res = { vids: 0, iframes: 0, videoSrc: '', vw: 0, vh: 0, innerSrc: '' };
                    if (!doc) return res;
                    var vids = doc.querySelectorAll('video');
                    var iframes = doc.querySelectorAll('iframe');
                    res.vids = vids.length;
                    res.iframes = iframes.length;
                    for (var i = 0; i < vids.length; i++) {
                      var v = vids[i];
                      try { v.muted = true; if (v.paused) v.play().catch(function(){}); } catch(e) {}
                      if (!res.videoSrc) res.videoSrc = v.currentSrc || v.src || '';
                      if (v.videoWidth > res.vw) { res.vw = v.videoWidth; res.vh = v.videoHeight; }
                    }
                    if (!res.videoSrc || vids.length === 0 || (vids[0] && vids[0].paused)) {
                      var sel = '.vjs-big-play-button,.plyr__control--overlaid,.plyr__control,.jw-display-icon-container,.jw-icon-display,.play-wrapper,.fp-playbtn,.play-btn,button,[role=button],[class*="play-btn" i],[class*="play-button" i]';
                      var btns = doc.querySelectorAll(sel);
                      for (var j = 0; j < btns.length && j < 8; j++) {
                        var b = btns[j];
                        var a = b.closest ? b.closest('a[href]') : null;
                        if (a && a.target === '_blank') continue;
                        try { b.click(); } catch(e) {}
                      }
                    }
                    for (var f = 0; f < iframes.length; f++) {
                      var fr = iframes[f];
                      if (!res.innerSrc && fr.src && /^http/i.test(fr.src)) res.innerSrc = fr.src;
                      try {
                        if (fr.contentDocument) {
                          var sub = scanDoc(fr.contentDocument);
                          res.vids += sub.vids;
                          res.iframes += sub.iframes;
                          if (!res.videoSrc && sub.videoSrc) res.videoSrc = sub.videoSrc;
                          if (sub.vw > res.vw) { res.vw = sub.vw; res.vh = sub.vh; }
                        }
                      } catch(e) {}
                    }
                    return res;
                  };
                  var s = scanDoc(document);
                  var netMans = (window.__wsNetManifests || []).slice(0, 12);
                  var bodyText = ((document.body && document.body.innerText) || '').replace(/\s+/g,' ').trim().slice(0, 220);
                  var htmlSnippet = '';
                  if (s.vids === 0 && netMans.length === 0) {
                    var bodyPart = document.body ? document.body.outerHTML.replace(/\s+/g, ' ').slice(0, 500) : '';
                    var scripts = Array.prototype.slice.call(document.scripts || []);
                    var scriptParts = [];
                    for (var si = 0; si < scripts.length; si++) {
                      var sc = scripts[si];
                      var txt = sc.textContent || '';
                      if (sc.src) {
                        scriptParts.push('SRC[' + si + ']:' + sc.src);
                      } else {
                        var sp = txt.indexOf('Remove sandbox');
                        if (sp === -1) sp = txt.indexOf('sandbox');
                        if (sp !== -1) {
                          scriptParts.push('SBX[' + si + ']@' + sp + ':' + txt.slice(Math.max(0, sp - 1400), sp + 600).replace(/\s+/g, ' '));
                        } else if (si > 0) {
                          scriptParts.push('S[' + si + ']:' + txt.replace(/\s+/g, ' ').slice(0, 800));
                        }
                      }
                    }
                    htmlSnippet = ('BODY:' + bodyPart + ' || SCRIPTS:' + scriptParts.join(' | ')).slice(0, 3000);
                  }
                  var rejections = (window.__wsRejections || []).slice(0, 4);
                  return JSON.stringify({
                    url: location.href,
                    title: (document.title || '').slice(0, 80),
                    bodyText: bodyText,
                    htmlSnippet: htmlSnippet,
                    rejections: rejections,
                    videoSrc: s.videoSrc,
                    width: s.vw,
                    height: s.vh,
                    hasPlayerDom: (s.vids > 0 || s.iframes > 0),
                    vids: s.vids,
                    iframes: s.iframes,
                    innerIframe: s.innerSrc,
                    netManifests: netMans
                  });
                })()
            """.trimIndent()

            val triedManifests = HashSet<String>()
            val manifestFailures = ArrayList<String>()
            var bestProbe: ManifestProbeResult? = null
            var bestRef = cleanEmbedUrl
            var bestOrig = originOf(cleanEmbedUrl)
            var embedHasPlayerDom = false
            var observedWidth = 0
            var observedHeight = 0
            var lastTitle = ""
            var lastBodyText = ""
            var lastHtmlSnippet = ""
            var lastRejections = ""
            var lastVids = 0
            var lastIframes = 0

            for (attempt in 0 until 16) {
                if (cancelled.get()) {
                    return EmbedProbeResult(ok = false, kind = "cancelled", error = "Cancelled", elapsedMs = System.currentTimeMillis() - started)
                }
                if (attempt == 0) {
                    manifestFoundLatch.await(700L, TimeUnit.MILLISECONDS)
                } else {
                    Thread.sleep(450L)
                }
                val wv = wvRef.get()
                if (wv != null) {
                    val domRaw = evalJsSync(wv, autoPlayAndInspectJs)
                    if (domRaw != null) {
                        try {
                            val obj = JSONObject(domRaw)
                            lastTitle = obj.optString("title", "")
                            lastBodyText = obj.optString("bodyText", "")
                            val snip = obj.optString("htmlSnippet", "")
                            if (snip.isNotBlank()) lastHtmlSnippet = snip
                            val rejArr = obj.optJSONArray("rejections")
                            if (rejArr != null && rejArr.length() > 0) {
                                lastRejections = (0 until rejArr.length()).joinToString(" | ") { rejArr.optString(it) }
                            }
                            lastVids = obj.optInt("vids", 0)
                            lastIframes = obj.optInt("iframes", 0)
                            if (obj.optBoolean("hasPlayerDom", false)) embedHasPlayerDom = true
                            val w = obj.optInt("width", 0)
                            val h = obj.optInt("height", 0)
                            if (w > observedWidth) { observedWidth = w; observedHeight = h }
                            val videoSrc = obj.optString("videoSrc", "")
                            if (videoSrc.startsWith("http", true) && !videoSrc.startsWith("blob:", true) &&
                                MANIFEST_URL_REGEX.containsMatchIn(videoSrc) && seenManifests.add(videoSrc)
                            ) {
                                manifestHeaders[videoSrc] = Pair(cleanEmbedUrl, originOf(cleanEmbedUrl))
                                capturedManifests.add(videoSrc)
                            }
                            val netArr = obj.optJSONArray("netManifests")
                            if (netArr != null) {
                                for (k in 0 until netArr.length()) {
                                    val mUrl = netArr.optString(k, "")
                                    if (mUrl.startsWith("http", true) && seenManifests.add(mUrl)) {
                                        manifestHeaders[mUrl] = Pair(cleanEmbedUrl, originOf(cleanEmbedUrl))
                                        capturedManifests.add(mUrl)
                                    }
                                }
                            }
                        } catch (_: Exception) {
                        }
                    }
                }

                for (mUrl in capturedManifests) {
                    if (!triedManifests.add(mUrl)) continue
                    if (cancelled.get()) break
                    val pair = manifestHeaders[mUrl] ?: Pair(cleanEmbedUrl, originOf(cleanEmbedUrl))
                    val cookie = try { CookieManager.getInstance().getCookie(mUrl).orEmpty() } catch (_: Exception) { "" }
                    val measured = LocalBitrateProbe.measureManifestBitrate(
                        baseClient = http,
                        manifestUrl = mUrl,
                        referer = pair.first,
                        origin = pair.second,
                        userAgent = DESKTOP_UA,
                        timeoutMs = 3500L,
                        cookie = cookie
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
                    val note = "attempt=$attempt manifestsSeen=${capturedManifests.size} vids=$lastVids iframes=$lastIframes"
                    Log.i(DIAG_TAG, "probeEmbed $cleanEmbedUrl -> ${bestProbe.kind} (${bestProbe.bitrateBps} bps) $note")
                    return EmbedProbeResult(
                        ok = true,
                        bitrateBps = bestProbe.bitrateBps,
                        width = if (bestProbe.width > 0) bestProbe.width else observedWidth,
                        height = if (bestProbe.height > 0) bestProbe.height else observedHeight,
                        kind = bestProbe.kind,
                        manifestUrl = bestProbe.manifestUrl,
                        embedUrl = cleanEmbedUrl,
                        referer = bestRef,
                        origin = bestOrig,
                        userAgent = DESKTOP_UA,
                        elapsedMs = System.currentTimeMillis() - started,
                        debugNote = note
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
                    embedUrl = cleanEmbedUrl,
                    referer = bestRef,
                    origin = bestOrig,
                    userAgent = DESKTOP_UA,
                    elapsedMs = System.currentTimeMillis() - started,
                    debugNote = "manifestsSeen=${capturedManifests.size} zero-bitrate"
                )
            }

            if (embedHasPlayerDom || capturedManifests.isNotEmpty()) {
                val note = "manifestsSeen=${capturedManifests.size} vids=$lastVids iframes=$lastIframes body=$lastBodyText rejections=$lastRejections blocked=${blockedSubs.joinToString(",")} console=${consoleLogs.joinToString(" | ")} html=$lastHtmlSnippet failures=${manifestFailures.joinToString(" | ")} errs=${probeErrors.joinToString(" | ")}"
                Log.i(DIAG_TAG, "probeEmbed $cleanEmbedUrl -> embed-iframe ($note)")
                return EmbedProbeResult(
                    ok = true,
                    bitrateBps = 0L,
                    width = observedWidth,
                    height = observedHeight,
                    kind = "embed-iframe",
                    manifestUrl = "",
                    embedUrl = cleanEmbedUrl,
                    referer = cleanReferer.ifBlank { cleanEmbedUrl },
                    origin = originOf(cleanReferer.ifBlank { cleanEmbedUrl }),
                    userAgent = DESKTOP_UA,
                    elapsedMs = System.currentTimeMillis() - started,
                    debugNote = note
                )
            }

            val rawTailNote = if (lastBodyText.contains("sandbox", true)) {
                try {
                    val reqB = okhttp3.Request.Builder()
                        .url(cleanEmbedUrl)
                        .header("User-Agent", DESKTOP_UA)
                        .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                    if (cleanReferer.isNotBlank()) reqB.header("Referer", cleanReferer)
                    http.newBuilder().callTimeout(4000L, TimeUnit.MILLISECONDS).build()
                        .newCall(reqB.get().build()).execute().use { res ->
                            val raw = res.body?.string().orEmpty()
                            val headEnd = raw.lastIndexOf("</head>", ignoreCase = true)
                            val tail = if (headEnd >= 0) raw.substring(headEnd) else raw.takeLast(3000)
                            val bundlePath = if (tail.contains("/js/bundle-jw.js")) "/js/bundle-jw.js" else if (tail.contains("/js/bundle.js")) "/js/bundle.js" else ""
                            var bundleSbx = ""
                            if (bundlePath.isNotBlank()) {
                                try {
                                    val bUrl = java.net.URL(java.net.URL(cleanEmbedUrl), bundlePath).toString()
                                    val bReq = okhttp3.Request.Builder().url(bUrl).header("User-Agent", DESKTOP_UA).header("Referer", cleanEmbedUrl).get().build()
                                    http.newBuilder().callTimeout(4500L, TimeUnit.MILLISECONDS).build().newCall(bReq).execute().use { bRes ->
                                        val bTxt = bRes.body?.string().orEmpty()
                                        val p1 = bTxt.indexOf("Remove sandbox", ignoreCase = true)
                                        val p2 = if (p1 >= 0) p1 else bTxt.indexOf("sandbox", ignoreCase = true)
                                        if (p2 >= 0) {
                                            bundleSbx = bTxt.substring(maxOf(0, p2 - 1800), minOf(bTxt.length, p2 + 800))
                                        } else {
                                            bundleSbx = "len=${bTxt.length} head=${bTxt.take(600)}"
                                        }
                                        Log.i(DIAG_TAG, "probeEmbed bundleSbx ($bUrl): $bundleSbx")
                                    }
                                } catch (be: Exception) {
                                    bundleSbx = "bundleErr:${be.message}"
                                }
                            }
                            Log.i(DIAG_TAG, "probeEmbed rawTail ($cleanEmbedUrl) len=${raw.length}: ${tail.take(2000)}")
                            ("TAIL:" + tail.take(900) + if (bundleSbx.isNotBlank()) " || BUNDLE:$bundleSbx" else "").replace(Regex("\\s+"), " ").take(3200)
                        }
                } catch (e: Exception) {
                    "rawTailErr:${e.message}"
                }
            } else ""

            val note = "pageFinished=${pageFinishedFlag.get()} title=$lastTitle body=$lastBodyText rejections=$lastRejections vids=$lastVids iframes=$lastIframes manifestsSeen=${capturedManifests.size}; blocked=${blockedSubs.joinToString(",")}; console=${consoleLogs.joinToString(" | ")}; html=$lastHtmlSnippet; rawTail=$rawTailNote; failures=${manifestFailures.joinToString(" | ")}; errs=${probeErrors.joinToString(" | ")}"
            Log.w(DIAG_TAG, "probeEmbed $cleanEmbedUrl -> no-stream ($note)")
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
