package com.willstream.tv

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.util.Log
import android.view.KeyEvent
import android.view.TextureView
import android.view.View
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import androidx.annotation.OptIn
import androidx.appcompat.app.AppCompatActivity
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.URI
import java.util.concurrent.Executors

@OptIn(UnstableApi::class)
class PlayerActivity : AppCompatActivity() {

    private class SlotRequestHeaders {
        @Volatile var referer: String = ""
        @Volatile var origin: String = ""
        @Volatile var userAgent: String = ""
    }

    private data class SlotRuntime(
        val payload: StreamSlotPayload,
        val container: FrameLayout,
        val playerView: PlayerView,
        val player: ExoPlayer,
        val headers: SlotRequestHeaders = SlotRequestHeaders(),
        var webView: WebView? = null,
        var candidateIndex: Int = 0,
        var consecutiveAds: Int = 0,
        var adBlocked: Boolean = false,
        var manualAd: Boolean = false,
        var lastJpeg: ByteArray? = null,
        var lastLabel: String = "game",
        var bufferingStartedAt: Long = 0L,
        var bufferingDiagnosticLogged: Boolean = false,
        var firstFrameDiagnosticLogged: Boolean = false,
        var firstFrameAt: Long = 0L,
        var candidateStartedAt: Long = 0L,
        var playedSampleMs: Long = 0L,
        var bufferedSampleMs: Long = 0L,
        var lastSampleAt: Long = 0L,
        val playbackEvents: ArrayList<JSONObject> = ArrayList()
    )

    private lateinit var prefs: Prefs
    private lateinit var api: ApiClient
    private lateinit var localSources: LocalSourceStore
    private lateinit var localWillblock: LocalWillblockDetector
    private val bg = Executors.newCachedThreadPool()
    private val ui = Handler(Looper.getMainLooper())

    private val slots = ArrayList<SlotRuntime>()
    private var focusedIndex = 0
    private var focusLayout = false
    private var isMuted = false
    private var willblockOverlayLoaded = false
    private var musicPlayer: ExoPlayer? = null
    private var willblockBusy = false

    private lateinit var panesContainer: FrameLayout
    private lateinit var willblockOverlay: FrameLayout
    private lateinit var willblockImage: ImageView
    private lateinit var willblockTitle: TextView
    private lateinit var fallbackPrompt: View
    private lateinit var fallbackText: TextView
    private lateinit var controlsBar: View
    private lateinit var playerTitle: TextView
    private lateinit var playerMeta: TextView
    private lateinit var playerToast: TextView

    private val hideControlsRunnable = Runnable { controlsBar.visibility = View.GONE }
    private val hideToastRunnable = Runnable { playerToast.visibility = View.GONE }

    private val monitorRunnable = object : Runnable {
        override fun run() {
            slots.forEach { sampleStability(it) }
            checkBuffering()
            pollWillblock()
            ui.postDelayed(this, 3000L)
        }
    }

    @Suppress("UNCHECKED_CAST")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_player)

        prefs = Prefs(this)
        api = ApiClient(prefs)
        localSources = LocalSourceStore(this, api.http)
        localWillblock = LocalWillblockDetector(this, api.http)

        panesContainer = findViewById(R.id.panesContainer)
        willblockOverlay = findViewById(R.id.willblockOverlay)
        willblockImage = findViewById(R.id.willblockImage)
        willblockTitle = findViewById(R.id.willblockTitle)
        fallbackPrompt = findViewById(R.id.fallbackPrompt)
        fallbackText = findViewById(R.id.fallbackText)
        controlsBar = findViewById(R.id.controlsBar)
        playerTitle = findViewById(R.id.playerTitle)
        playerMeta = findViewById(R.id.playerMeta)
        playerToast = findViewById(R.id.playerToast)

        val payloads = (intent.getSerializableExtra(EXTRA_SLOTS) as? ArrayList<StreamSlotPayload>) ?: ArrayList()
        if (payloads.isEmpty()) {
            finish()
            return
        }

        for ((idx, payload) in payloads.take(4).withIndex()) {
            val container = FrameLayout(this)
            val playerView = layoutInflater.inflate(R.layout.item_player_view, container, false) as PlayerView
            val slotHeaders = SlotRequestHeaders()
            val slotHttp = api.http.newBuilder()
                .addInterceptor { chain ->
                    val orig = chain.request()
                    val b = orig.newBuilder()
                    if (slotHeaders.userAgent.isNotBlank()) b.header("User-Agent", slotHeaders.userAgent)
                    if (slotHeaders.referer.isNotBlank()) b.header("Referer", slotHeaders.referer)
                    if (slotHeaders.origin.isNotBlank()) b.header("Origin", slotHeaders.origin)
                    chain.proceed(b.build())
                }
                .build()
            val slotDataSourceFactory = OkHttpDataSource.Factory(slotHttp)
            val player = ExoPlayer.Builder(this)
                .setMediaSourceFactory(DefaultMediaSourceFactory(slotDataSourceFactory))
                .build()
            playerView.player = player
            container.addView(playerView, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
            panesContainer.addView(container)

            val runtime = SlotRuntime(payload, container, playerView, player, slotHeaders)
            player.addListener(object : Player.Listener {
                override fun onPlaybackStateChanged(state: Int) {
                    recordPlaybackEvent(runtime, state)
                    if (state == Player.STATE_BUFFERING) {
                        if (runtime.bufferingStartedAt == 0L) runtime.bufferingStartedAt = System.currentTimeMillis()
                    } else {
                        runtime.bufferingStartedAt = 0L
                        if (idx == focusedIndex) fallbackPrompt.visibility = View.GONE
                    }
                }

                override fun onPlayerError(error: PlaybackException) {
                    sendStability(runtime, failure = true)
                    val report = createPlaybackDiagnostic(runtime, "player-error", error)
                    saveAndReportDiagnostic(report)
                    if (prefs.autoFallbackEnabled && runtime.firstFrameAt == 0L &&
                        runtime.candidateIndex + 1 < runtime.payload.candidates.size) {
                        ui.post {
                            if (!isFinishing && !isDestroyed) loadCandidate(runtime, runtime.candidateIndex + 1)
                        }
                        return
                    }
                    if (idx == focusedIndex) {
                        if (prefs.autoFallbackEnabled) {
                            showFallbackPrompt("Playback failed (${error.errorCodeName}) — switch source?")
                        } else {
                            showToast("Playback failed: ${error.errorCodeName}")
                        }
                    }
                }
            })
            player.addAnalyticsListener(object : AnalyticsListener {
                override fun onRenderedFirstFrame(eventTime: AnalyticsListener.EventTime, output: Any, renderTimeMs: Long) {
                    ui.post {
                        runtime.firstFrameAt = System.currentTimeMillis()
                        recordDiagnosticEvent(runtime, "first-frame-rendered", JSONObject().put("renderTimeMs", renderTimeMs))
                    }
                }
            })

            slots.add(runtime)
            loadCandidate(runtime, 0)
        }

        bindButtons()
        panesContainer.post {
            applyLayout()
            syncAudio()
            updateControlsText()
        }

        preloadWillblockOverlay()
        ui.postDelayed(monitorRunnable, 3000L)
    }

    private fun bindButtons() {
        findViewById<Button>(R.id.btnNextSource).setOnClickListener { switchToNextCandidate(focusedSlot()) }
        findViewById<Button>(R.id.btnDiagnostics).setOnClickListener {
            showStreamDiagnostics(prefs.lastStreamDiagnostic)
        }
        findViewById<Button>(R.id.btnLayoutToggle).setOnClickListener {
            focusLayout = !focusLayout
            applyLayout()
            showToast(if (focusLayout) "Layout: Focus" else "Layout: Grid")
        }
        findViewById<Button>(R.id.btnMuteToggle).setOnClickListener {
            isMuted = !isMuted
            syncAudio()
            showToast(if (isMuted) "Audio Muted" else "Audio Unmuted")
        }
        findViewById<Button>(R.id.btnManualAd).setOnClickListener {
            val s = focusedSlot() ?: return@setOnClickListener
            s.manualAd = !s.manualAd
            syncWillblockOverlay()
            showToast(if (s.manualAd) "Manual Ad Break ON" else "Manual Ad Break OFF")
        }
        findViewById<Button>(R.id.btnWrongRead).setOnClickListener { reportWrongRead() }
        findViewById<Button>(R.id.btnExitPlayer).setOnClickListener { finish() }
        findViewById<Button>(R.id.btnFallbackSwitch).setOnClickListener {
            fallbackPrompt.visibility = View.GONE
            switchToNextCandidate(focusedSlot())
        }
        findViewById<Button>(R.id.btnFallbackDismiss).setOnClickListener {
            fallbackPrompt.visibility = View.GONE
            focusedSlot()?.bufferingStartedAt = 0L
        }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        val controlsVisible = controlsBar.visibility == View.VISIBLE
        val fallbackVisible = fallbackPrompt.visibility == View.VISIBLE
        if (controlsVisible && keyCode != KeyEvent.KEYCODE_BACK && keyCode != KeyEvent.KEYCODE_MENU) {
            resetControlsAutoHide()
        }
        when (keyCode) {
            KeyEvent.KEYCODE_BACK -> {
                if (controlsVisible) {
                    controlsBar.visibility = View.GONE
                    ui.removeCallbacks(hideControlsRunnable)
                    return true
                }
                if (fallbackVisible) {
                    fallbackPrompt.visibility = View.GONE
                    return true
                }
                val s = focusedSlot()
                if (s != null && s.manualAd) {
                    s.manualAd = false
                    syncWillblockOverlay()
                    return true
                }
                finish()
                return true
            }
            KeyEvent.KEYCODE_MENU -> {
                toggleControls()
                return true
            }
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> {
                if (!controlsVisible && !fallbackVisible) {
                    toggleControls()
                    return true
                }
            }
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                toggleFocusedPlayPause()
                return true
            }
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD, KeyEvent.KEYCODE_MEDIA_NEXT -> {
                switchToNextCandidate(focusedSlot())
                return true
            }
            KeyEvent.KEYCODE_MEDIA_REWIND, KeyEvent.KEYCODE_MEDIA_PREVIOUS -> {
                switchToPreviousCandidate(focusedSlot())
                return true
            }
            KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_DPAD_DOWN -> {
                if (!controlsVisible && !fallbackVisible) {
                    if (slots.size > 1) {
                        stepFocus(1)
                    } else if (keyCode == KeyEvent.KEYCODE_DPAD_DOWN) {
                        toggleControls()
                    }
                    return true
                }
            }
            KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_UP -> {
                if (!controlsVisible && !fallbackVisible) {
                    if (slots.size > 1) {
                        stepFocus(-1)
                    } else if (keyCode == KeyEvent.KEYCODE_DPAD_UP) {
                        toggleControls()
                    }
                    return true
                }
            }
            KeyEvent.KEYCODE_CHANNEL_UP, KeyEvent.KEYCODE_PAGE_UP -> {
                if (slots.size > 1) {
                    stepFocus(1)
                } else {
                    switchToNextCandidate(focusedSlot())
                }
                return true
            }
            KeyEvent.KEYCODE_CHANNEL_DOWN, KeyEvent.KEYCODE_PAGE_DOWN -> {
                if (slots.size > 1) {
                    stepFocus(-1)
                } else {
                    val s = focusedSlot()
                    if (s != null) {
                        s.manualAd = !s.manualAd
                        syncWillblockOverlay()
                    }
                }
                return true
            }
        }
        return super.onKeyDown(keyCode, event)
    }

    private fun toggleFocusedPlayPause() {
        val s = focusedSlot() ?: return
        val wv = s.webView
        if (wv != null) {
            wv.evaluateJavascript(
                "(function(){var v=document.querySelector('video');if(!v)return 'none';if(v.paused){v.play();return 'playing';}v.pause();return 'paused';})()"
            ) { res ->
                when (res?.trim('"')) {
                    "playing" -> showToast("Playing")
                    "paused" -> showToast("Paused")
                    else -> {
                        isMuted = !isMuted
                        syncAudio()
                        showToast(if (isMuted) "Audio Muted" else "Audio Unmuted")
                    }
                }
            }
            return
        }
        val p = s.player
        if (p.isPlaying) {
            p.pause()
            showToast("Paused")
        } else {
            p.play()
            showToast("Playing")
        }
    }

    private fun resetControlsAutoHide() {
        ui.removeCallbacks(hideControlsRunnable)
        ui.postDelayed(hideControlsRunnable, 8000L)
    }

    private fun focusedSlot(): SlotRuntime? = slots.getOrNull(focusedIndex)

    private fun stepFocus(delta: Int) {
        if (slots.isEmpty()) return
        focusedIndex = (focusedIndex + delta + slots.size) % slots.size
        applyLayout()
        syncAudio()
        syncWillblockOverlay()
        updateControlsText()
        focusedSlot()?.let { showToast("Focus: ${it.payload.title}") }
    }

    private fun toggleControls() {
        if (controlsBar.visibility == View.VISIBLE) {
            controlsBar.visibility = View.GONE
            ui.removeCallbacks(hideControlsRunnable)
        } else {
            updateControlsText()
            controlsBar.visibility = View.VISIBLE
            findViewById<Button>(R.id.btnNextSource).requestFocus()
            resetControlsAutoHide()
        }
    }

    private fun updateControlsText() {
        val s = focusedSlot() ?: return
        val cand = s.payload.candidates.getOrNull(s.candidateIndex)
        playerTitle.text = "${s.payload.title}  —  ${cand?.title ?: "Stream"}"
        val idxText = "${s.candidateIndex + 1}/${s.payload.candidates.size}"
        playerMeta.text = listOf(cand?.qualityLabel().orEmpty(), "Source $idxText").filter { it.isNotBlank() }.joinToString("  •  ")
    }

    private fun loadCandidate(slot: SlotRuntime, index: Int) {
        val cand = slot.payload.candidates.getOrNull(index) ?: return
        sendStability(slot)
        slot.candidateIndex = index
        slot.consecutiveAds = 0
        slot.adBlocked = false
        slot.bufferingStartedAt = 0L
        slot.bufferingDiagnosticLogged = false
        slot.firstFrameDiagnosticLogged = false
        slot.firstFrameAt = 0L
        slot.candidateStartedAt = System.currentTimeMillis()
        slot.lastSampleAt = slot.candidateStartedAt
        slot.playbackEvents.clear()

        val targetUrl = cand.proxyUrl.ifBlank { cand.manifestUrl }
        if (targetUrl.isNotBlank()) {
            destroySlotWebView(slot)
            slot.playerView.visibility = View.VISIBLE
            if (cand.proxyUrl.isBlank()) {
                slot.headers.referer = cand.referer
                slot.headers.origin = cand.origin
                slot.headers.userAgent = cand.userAgent
            } else {
                slot.headers.referer = ""
                slot.headers.origin = ""
                slot.headers.userAgent = ""
            }
            recordDiagnosticEvent(slot, "candidate-selected", JSONObject()
                .put("candidateIndex", index)
                .put("candidateCount", slot.payload.candidates.size)
                .put("streamKind", cand.kind)
                .put("host", Uri.parse(targetUrl).host.orEmpty()))
            val mediaItemBuilder = MediaItem.Builder().setUri(Uri.parse(targetUrl))
            val streamKind = cand.kind.lowercase()
            when {
                streamKind.startsWith("hls") || streamKind == "m3u8" ->
                    mediaItemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8)
                streamKind == "dash" || streamKind == "mpd" ->
                    mediaItemBuilder.setMimeType(MimeTypes.APPLICATION_MPD)
            }
            val mediaItem = mediaItemBuilder.build()
            slot.player.setMediaItem(mediaItem)
            slot.player.prepare()
            slot.player.playWhenReady = true
        } else if (cand.sourceUrl.isNotBlank()) {
            slot.player.stop()
            slot.player.clearMediaItems()
            slot.playerView.visibility = View.GONE
            recordDiagnosticEvent(slot, "candidate-selected", JSONObject()
                .put("candidateIndex", index)
                .put("candidateCount", slot.payload.candidates.size)
                .put("streamKind", cand.kind.ifBlank { "embed-iframe" })
                .put("host", Uri.parse(cand.sourceUrl).host.orEmpty()))
            loadIframeIntoSlot(slot, cand)
        }
        updateControlsText()
        syncWillblockOverlay()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun loadIframeIntoSlot(slot: SlotRuntime, cand: StreamCandidate) {
        destroySlotWebView(slot)
        val embedUrl = cand.sourceUrl
        val initialHost = try { URI(embedUrl).host?.lowercase().orEmpty() } catch (_: Exception) { "" }
        val wv = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            settings.setSupportMultipleWindows(true)
            settings.userAgentString = cand.userAgent.ifBlank { WebViewStreamExtractor.DESKTOP_UA }
            isFocusable = false
            isFocusableInTouchMode = false
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(wv, true)
        wv.webChromeClient = object : WebChromeClient() {
            override fun onCreateWindow(view: WebView?, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message?): Boolean = false
            override fun onPermissionRequest(request: PermissionRequest?) {
                val res = request?.resources ?: return
                val allow = res.filter { it == PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID }.toTypedArray()
                if (allow.isNotEmpty()) {
                    request.grant(allow)
                } else {
                    request.deny()
                }
            }
            override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                if (consoleMessage != null) {
                    Log.i("WillStreamDiag", "player.console [${consoleMessage.messageLevel()}] ${consoleMessage.message()} (${consoleMessage.sourceId()}:${consoleMessage.lineNumber()})")
                }
                return super.onConsoleMessage(consoleMessage)
            }
        }
        val antiSandboxShim = """
            (function() {
              try {
                var noop = function() {};
                var fakeWin = {
                  closed: false, close: noop, focus: noop, blur: noop, postMessage: noop,
                  location: { href: 'about:blank', replace: noop, assign: noop },
                  document: { write: noop, writeln: noop, open: noop, close: noop }
                };
                Object.defineProperty(window, 'open', {
                  configurable: true,
                  writable: true,
                  value: function() { return fakeWin; }
                });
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
            val rules = WebViewStreamExtractor.buildDocumentStartOriginRules(embedUrl)
            if (rules.isNotEmpty() && androidx.webkit.WebViewFeature.isFeatureSupported(androidx.webkit.WebViewFeature.DOCUMENT_START_SCRIPT)) {
                androidx.webkit.WebViewCompat.addDocumentStartJavaScript(wv, antiSandboxShim, rules)
            }
        } catch (e: Exception) {
            Log.w("WillStreamDiag", "player addDocumentStartJavaScript failed: ${e.message}")
        }
        wv.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                view?.evaluateJavascript(antiSandboxShim, null)
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url?.toString().orEmpty()
                if (request?.isForMainFrame == true) {
                    val host = try { URI(url).host?.lowercase().orEmpty() } catch (_: Exception) { "" }
                    if (LocalAdBlocker.isBlocked(url) || !LocalAdBlocker.isSameSiteFamily(host, initialHost)) {
                        Log.w("WillStreamDiag", "player.blockedMainNav $url (host=$host initial=$initialHost)")
                        return true
                    }
                }
                return LocalAdBlocker.isBlocked(url)
            }

            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                val url = request?.url?.toString().orEmpty()
                return if (LocalAdBlocker.isBlocked(url)) {
                    Log.i("WillStreamDiag", "player.blockedSubReq $url")
                    WebResourceResponse("text/plain", "utf-8", 200, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))
                } else null
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                val js = antiSandboxShim + "\n" + """
                    (function() {
                      var vids = document.querySelectorAll('video');
                      for (var i = 0; i < vids.length; i++) {
                        try { vids[i].play().catch(function(){}); } catch(e) {}
                      }
                      var btns = document.querySelectorAll('button,.vjs-big-play-button,.plyr__control,.jw-display-icon-container,.play-wrapper,.play-btn');
                      if (vids.length === 0 || (vids[0] && vids[0].paused)) {
                        for (var j = 0; j < btns.length && j < 4; j++) {
                          try { btns[j].click(); } catch(e) {}
                        }
                      }
                      var frms = document.querySelectorAll('iframe');
                      var frmList = [];
                      for (var fi = 0; fi < frms.length; fi++) frmList.push(frms[fi].outerHTML.slice(0, 180));
                      var scList = [];
                      var scAll = document.scripts || [];
                      for (var si = 0; si < scAll.length; si++) {
                        var sc = scAll[si];
                        var txt = sc.textContent || '';
                        if (sc.src) {
                          scList.push('SRC[' + si + ']:' + sc.src);
                        } else {
                          var p = txt.indexOf('Remove sandbox');
                          if (p === -1) p = txt.indexOf('sandbox');
                          if (p !== -1) {
                            scList.push('SANDBOX_CTX[' + si + ']@' + p + ':' + txt.slice(Math.max(0, p - 1400), p + 600));
                          } else if (si > 0) {
                            scList.push('INL[' + si + '](' + txt.length + '):' + txt.slice(0, 800));
                          }
                        }
                      }
                      return JSON.stringify({
                        vids: vids.length,
                        iframes: frms.length,
                        frmList: frmList,
                        scripts: scList,
                        text: ((document.body && document.body.innerText) || '').replace(/\s+/g,' ').trim().slice(0, 260)
                      });
                    })();
                """.trimIndent()
                view?.evaluateJavascript(js) { res ->
                    Log.i("WillStreamDiag", "player.onPageFinished $url -> $res")
                }
            }
        }
        slot.webView = wv
        slot.container.addView(wv, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        val headers = if (cand.referer.isNotBlank()) mapOf("Referer" to cand.referer) else emptyMap()
        wv.loadUrl(embedUrl, headers)
    }

    private fun destroySlotWebView(slot: SlotRuntime) {
        val wv = slot.webView ?: return
        slot.webView = null
        try {
            slot.container.removeView(wv)
            wv.stopLoading()
            wv.loadUrl("about:blank")
            wv.destroy()
        } catch (_: Exception) {
        }
    }

    private fun switchToNextCandidate(slot: SlotRuntime?) = switchCandidate(slot, 1)

    private fun switchToPreviousCandidate(slot: SlotRuntime?) = switchCandidate(slot, -1)

    private fun switchCandidate(slot: SlotRuntime?, delta: Int) {
        if (slot == null || slot.payload.candidates.size <= 1) {
            showToast("No backup sources available")
            return
        }
        val count = slot.payload.candidates.size
        val next = (slot.candidateIndex + delta + count) % count
        loadCandidate(slot, next)
        val cand = slot.payload.candidates[next]
        showToast("Switched (${next + 1}/$count) to ${cand.title} (${cand.qualityLabel().ifBlank { "auto" }})")
    }

    private fun applyLayout() {
        val w = panesContainer.width
        val h = panesContainer.height
        if (w <= 0 || h <= 0) return

        val n = slots.size
        for ((i, slot) in slots.withIndex()) {
            val lp = FrameLayout.LayoutParams(w, h)
            when {
                n == 1 -> {
                    lp.width = w; lp.height = h; lp.leftMargin = 0; lp.topMargin = 0
                }
                n == 2 -> {
                    if (focusLayout) {
                        if (i == focusedIndex) {
                            lp.width = w; lp.height = h; lp.leftMargin = 0; lp.topMargin = 0
                        } else {
                            lp.width = w / 3; lp.height = h / 3; lp.leftMargin = w - lp.width - 20; lp.topMargin = h - lp.height - 20
                            slot.container.bringToFront()
                        }
                    } else {
                        lp.width = w / 2; lp.height = h; lp.leftMargin = i * (w / 2); lp.topMargin = 0
                    }
                }
                else -> {
                    if (focusLayout && i == focusedIndex) {
                        lp.width = w; lp.height = h; lp.leftMargin = 0; lp.topMargin = 0
                    } else if (focusLayout) {
                        val thumbSlot = if (i < focusedIndex) i else i - 1
                        val tw = w / 4
                        val th = h / 4
                        lp.width = tw; lp.height = th
                        lp.leftMargin = w - tw - 16
                        lp.topMargin = 16 + thumbSlot * (th + 10)
                        slot.container.bringToFront()
                    } else {
                        val col = i % 2
                        val row = i / 2
                        lp.width = w / 2; lp.height = h / 2
                        lp.leftMargin = col * (w / 2)
                        lp.topMargin = row * (h / 2)
                    }
                }
            }
            slot.container.layoutParams = lp
            slot.container.setBackgroundResource(
                if (n > 1 && i == focusedIndex) R.drawable.pane_border_focused else R.drawable.pane_border_normal
            )
            slot.container.setPadding(if (n > 1) 4 else 0, if (n > 1) 4 else 0, if (n > 1) 4 else 0, if (n > 1) 4 else 0)
        }
    }

    private fun syncAudio() {
        val showAdMusic = shouldShowWillblockOverlay() && prefs.willblockMusicEnabled
        for ((i, slot) in slots.withIndex()) {
            val activeAudio = !isMuted && i == focusedIndex && !showAdMusic
            slot.player.volume = if (activeAudio) 1f else 0f
            slot.webView?.evaluateJavascript(
                "document.querySelectorAll('video,audio').forEach(function(m){m.muted=${!activeAudio};});",
                null
            )
        }
        if (showAdMusic) {
            startAdMusic()
        } else {
            musicPlayer?.pause()
        }
    }

    private fun checkBuffering() {
        val s = focusedSlot() ?: return
        if (s.webView != null) return
        if (
            s.player.playWhenReady &&
            s.player.playbackState == Player.STATE_READY &&
            s.firstFrameAt == 0L &&
            s.candidateStartedAt > 0L &&
            System.currentTimeMillis() - s.candidateStartedAt > 8000L &&
            !s.firstFrameDiagnosticLogged
        ) {
            s.firstFrameDiagnosticLogged = true
            saveAndReportDiagnostic(createPlaybackDiagnostic(s, "ready-without-first-frame", null))
            sendStability(s, failure = true)
            if (prefs.autoFallbackEnabled && s.candidateIndex + 1 < s.payload.candidates.size) {
                loadCandidate(s, s.candidateIndex + 1)
                return
            }
        }
        if (s.bufferingStartedAt > 0L && System.currentTimeMillis() - s.bufferingStartedAt > 6500L) {
            if (!s.bufferingDiagnosticLogged) {
                s.bufferingDiagnosticLogged = true
                saveAndReportDiagnostic(createPlaybackDiagnostic(s, "buffering-timeout", null))
                if (s.firstFrameAt == 0L) {
                    s.bufferedSampleMs = maxOf(s.bufferedSampleMs, System.currentTimeMillis() - s.bufferingStartedAt)
                    sendStability(s, failure = true)
                }
            }
            if (!prefs.autoFallbackEnabled) return
            if (s.firstFrameAt == 0L && s.candidateIndex + 1 < s.payload.candidates.size) {
                loadCandidate(s, s.candidateIndex + 1)
                return
            }
            if (s.payload.candidates.size > 1) {
                showFallbackPrompt("Stream is buffering — switch to backup source?")
            }
        }
    }

    private fun sampleStability(slot: SlotRuntime) {
        if (slot.webView != null) return
        val now = System.currentTimeMillis()
        val elapsed = (now - slot.lastSampleAt).coerceIn(0L, 4000L)
        slot.lastSampleAt = now
        if (!slot.player.playWhenReady || now - slot.candidateStartedAt < 8000L) return
        if (slot.player.playbackState == Player.STATE_BUFFERING) slot.bufferedSampleMs += elapsed
        else if (slot.player.isPlaying) slot.playedSampleMs += elapsed
        if (slot.playedSampleMs + slot.bufferedSampleMs >= 15000L) sendStability(slot)
    }

    private fun sendStability(slot: SlotRuntime, failure: Boolean = false) {
        val candidate = slot.payload.candidates.getOrNull(slot.candidateIndex) ?: return
        val source = candidate.sourceUrl.ifBlank { Uri.parse(candidate.manifestUrl).host?.let { "https://$it" }.orEmpty() }
        if (source.isBlank() || (!failure && slot.playedSampleMs + slot.bufferedSampleMs == 0L)) return
        val played = slot.playedSampleMs
        val buffered = slot.bufferedSampleMs
        slot.playedSampleMs = 0L
        slot.bufferedSampleMs = 0L
        if (prefs.standaloneMode) {
            localSources.record(source, failure = if (failure) 1.0 else 0.0, playedMs = played.toDouble(), bufferedMs = buffered.toDouble())
            if (candidate.listingSourceUrl.isNotBlank()) {
                localSources.record(candidate.listingSourceUrl, failure = if (failure) 1.0 else 0.0, playedMs = played.toDouble(), bufferedMs = buffered.toDouble())
            }
            return
        }
        val report = JSONObject().put("stage", "playback-sample")
            .put("sourceUrl", source)
            .put("listingSourceUrl", candidate.listingSourceUrl)
            .put("playedMs", played)
            .put("bufferedMs", buffered)
            .put("failure", if (failure) 1 else 0)
            .toString()
        bg.execute { api.reportStreamDiagnostic(report) }
    }

    private fun playbackStateName(state: Int): String = when (state) {
        Player.STATE_IDLE -> "idle"
        Player.STATE_BUFFERING -> "buffering"
        Player.STATE_READY -> "ready"
        Player.STATE_ENDED -> "ended"
        else -> "unknown-$state"
    }

    private fun recordPlaybackEvent(slot: SlotRuntime, state: Int) {
        recordDiagnosticEvent(slot, "playback-state", JSONObject()
            .put("state", playbackStateName(state))
            .put("positionMs", slot.player.currentPosition)
            .put("isPlaying", slot.player.isPlaying)
            .put("videoWidth", slot.player.videoFormat?.width ?: 0)
            .put("videoHeight", slot.player.videoFormat?.height ?: 0))
    }

    private fun recordDiagnosticEvent(slot: SlotRuntime, event: String, details: JSONObject) {
        if (slot.playbackEvents.size >= 30) slot.playbackEvents.removeAt(0)
        slot.playbackEvents.add(JSONObject()
            .put("at", System.currentTimeMillis())
            .put("event", event)
            .put("details", details))
    }

    private fun createPlaybackDiagnostic(slot: SlotRuntime, stage: String, error: PlaybackException?): String {
        val candidate = slot.payload.candidates.getOrNull(slot.candidateIndex)
        val targetUrl = candidate?.proxyUrl?.takeIf { it.isNotBlank() } ?: candidate?.manifestUrl.orEmpty()
        val causeChain = ArrayList<String>()
        var cause = error?.cause
        var depth = 0
        while (cause != null && depth < 6) {
            causeChain.add(sanitizeDiagnosticText("${cause.javaClass.simpleName}: ${cause.message.orEmpty()}"))
            cause = cause.cause
            depth += 1
        }
        val events = JSONArray()
        slot.playbackEvents.forEach { events.put(it) }
        return JSONObject()
            .put("schemaVersion", 1)
            .put("runId", "tv-${System.currentTimeMillis()}-${slot.candidateIndex}")
            .put("platform", "android-tv")
            .put("stage", stage)
            .put("outcome", when {
                error != null -> "player-error"
                stage == "ready-without-first-frame" -> "no-rendered-frame"
                stage == "buffering-timeout" -> "buffering-timeout"
                else -> "playback-incomplete"
            })
            .put("game", slot.payload.title)
            .put("candidate", candidate?.title.orEmpty())
            .put("websiteHost", candidate?.websiteHost.orEmpty())
            .put("playbackHost", Uri.parse(targetUrl).host.orEmpty())
            .put("streamKind", candidate?.kind.orEmpty())
            .put("candidateIndex", slot.candidateIndex)
            .put("candidateCount", slot.payload.candidates.size)
            .put("elapsedMs", if (slot.candidateStartedAt > 0) System.currentTimeMillis() - slot.candidateStartedAt else 0)
            .put("playbackState", playbackStateName(slot.player.playbackState))
            .put("isPlaying", slot.player.isPlaying)
            .put("positionMs", slot.player.currentPosition)
            .put("videoWidth", slot.player.videoFormat?.width ?: 0)
            .put("videoHeight", slot.player.videoFormat?.height ?: 0)
            .put("errorCode", error?.errorCodeName.orEmpty())
            .put("errorMessage", sanitizeDiagnosticText(error?.message.orEmpty()))
            .put("causeChain", JSONArray(causeChain))
            .put("events", events)
            .toString(2)
    }

    private fun sanitizeDiagnosticText(raw: String): String = Regex("""https?://[^\s"'<>]+""", RegexOption.IGNORE_CASE)
        .replace(raw) { match -> Uri.parse(match.value).host?.let { "https://$it/[redacted]" } ?: "[redacted URL]" }

    private fun saveAndReportDiagnostic(report: String) {
        prefs.lastStreamDiagnostic = report
        Log.e("WillStreamDiag", report)
        if (!prefs.standaloneMode) {
            bg.execute { api.reportStreamDiagnostic(report) }
        }
    }

    private fun showFallbackPrompt(msg: String) {
        fallbackText.text = msg
        fallbackPrompt.visibility = View.VISIBLE
        findViewById<Button>(R.id.btnFallbackSwitch).requestFocus()
    }

    private fun shouldShowWillblockOverlay(): Boolean {
        val s = focusedSlot() ?: return false
        return s.manualAd || s.adBlocked
    }

    private fun syncWillblockOverlay() {
        val show = shouldShowWillblockOverlay()
        val s = focusedSlot()
        willblockTitle.text = if (s?.manualAd == true) "MANUAL AD BREAK" else "COMMERCIAL BREAK"
        willblockOverlay.visibility = if (show) View.VISIBLE else View.GONE
        syncAudio()
    }

    private fun preloadWillblockOverlay() {
        if (prefs.standaloneMode) {
            bg.execute {
                try {
                    val bmp = assets.open("willblock/overlay.jpg").use { BitmapFactory.decodeStream(it) }
                    if (bmp != null) {
                        willblockOverlayLoaded = true
                        ui.post { willblockImage.setImageBitmap(bmp) }
                    }
                } catch (_: Exception) {
                }
            }
            return
        }
        bg.execute {
            try {
                val url = api.assetUrl("/api/tv/assets/overlay")
                val req = Request.Builder().url(url).get().build()
                api.http.newCall(req).execute().use { res ->
                    val bytes = res.body?.bytes()
                    if (res.isSuccessful && bytes != null) {
                        val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                        if (bmp != null) {
                            willblockOverlayLoaded = true
                            ui.post { willblockImage.setImageBitmap(bmp) }
                        }
                    }
                }
            } catch (_: Exception) {
                // Keep dark fallback overlay
            }
        }
    }

    private fun startAdMusic() {
        if (prefs.standaloneMode) return
        if (musicPlayer == null) {
            val dataSourceFactory = OkHttpDataSource.Factory(api.http)
            musicPlayer = ExoPlayer.Builder(this)
                .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
                .build().apply {
                    repeatMode = Player.REPEAT_MODE_ONE
                    setMediaItem(MediaItem.fromUri(Uri.parse(api.assetUrl("/api/tv/assets/music"))))
                    prepare()
                }
        }
        musicPlayer?.play()
    }

    private fun pollWillblock() {
        if (!prefs.willblockEnabled || willblockBusy) return
        val s = focusedSlot() ?: return
        if (s.webView != null || s.manualAd || !s.player.isPlaying) return
        if (!prefs.standaloneMode && !s.payload.isNba) return

        val textureView = s.playerView.videoSurfaceView as? TextureView ?: return
        val bmp: Bitmap = textureView.getBitmap(224, 224) ?: return
        willblockBusy = true
        val standalone = prefs.standaloneMode

        bg.execute {
            try {
                val baos = ByteArrayOutputStream()
                bmp.compress(Bitmap.CompressFormat.JPEG, 75, baos)
                val jpeg = baos.toByteArray()
                s.lastJpeg = jpeg

                val pred = if (standalone) {
                    localWillblock.classifyBitmap(bmp, s.payload.league)
                } else {
                    api.classifyFrame(jpeg)
                }
                bmp.recycle()
                if (pred.ok) {
                    s.lastLabel = pred.label
                    if (pred.isAd) {
                        s.consecutiveAds += 1
                        if (s.consecutiveAds >= 2) {
                            s.adBlocked = true
                        }
                    } else {
                        s.consecutiveAds = 0
                        s.adBlocked = false
                    }
                    ui.post { syncWillblockOverlay() }
                }
            } finally {
                if (!bmp.isRecycled) bmp.recycle()
                willblockBusy = false
            }
        }
    }

    private fun reportWrongRead() {
        val s = focusedSlot() ?: return
        val jpeg = s.lastJpeg
        if (jpeg == null) {
            showToast("No Willblock scan captured yet")
            return
        }
        val label = s.lastLabel
        if (prefs.standaloneMode) {
            val targetLabel = if (label == "ad") "game" else "ad"
            bg.execute {
                try {
                    val dir = File(File(filesDir, "willblock_mistakes"), targetLabel)
                    dir.mkdirs()
                    FileOutputStream(File(dir, "sample_${System.currentTimeMillis()}.jpg")).use { it.write(jpeg) }
                    ui.post { showToast("Saved wrong-read sample as $targetLabel") }
                } catch (e: Exception) {
                    ui.post { showToast("Could not save sample: ${e.message}") }
                }
            }
            return
        }
        bg.execute {
            val (ok, msg) = api.reportMistake(jpeg, label, s.payload.title)
            ui.post { showToast(if (ok) "Training mistake: $msg" else msg) }
        }
    }

    private fun showToast(text: String) {
        playerToast.text = text
        playerToast.visibility = View.VISIBLE
        ui.removeCallbacks(hideToastRunnable)
        ui.postDelayed(hideToastRunnable, 3000L)
    }

    override fun onDestroy() {
        super.onDestroy()
        ui.removeCallbacks(monitorRunnable)
        ui.removeCallbacks(hideControlsRunnable)
        ui.removeCallbacks(hideToastRunnable)
        musicPlayer?.release()
        musicPlayer = null
        localWillblock.close()

        val sessionIds = slots.flatMap { it.payload.candidates.mapNotNull { c -> c.proxySessionId.takeIf(String::isNotBlank) } }
        for (slot in slots) {
            sendStability(slot)
            destroySlotWebView(slot)
            slot.player.release()
        }
        slots.clear()

        if (sessionIds.isNotEmpty() && !prefs.standaloneMode) {
            bg.execute {
                for (sid in sessionIds) api.deleteProxySession(sid)
            }
        }
        bg.shutdown()
    }

    companion object {
        const val EXTRA_SLOTS = "extra_slots"
    }
}
