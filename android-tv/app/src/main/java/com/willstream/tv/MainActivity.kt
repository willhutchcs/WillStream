package com.willstream.tv

import android.content.Intent
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.KeyEvent
import android.view.View
import android.view.animation.Animation
import android.view.animation.LinearInterpolator
import android.view.animation.RotateAnimation
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.RecyclerView
import okhttp3.Request
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : AppCompatActivity() {

    private lateinit var prefs: Prefs
    private lateinit var api: ApiClient
    private lateinit var localScoreboard: LocalScoreboardClient
    private lateinit var localSources: LocalSourceStore
    private lateinit var localResolver: LocalStreamResolver
    private lateinit var localWillblock: LocalWillblockDetector
    private lateinit var adapter: GameAdapter
    private var sseClient: SseClient? = null

    private val bg = Executors.newCachedThreadPool()
    private val ui = Handler(Looper.getMainLooper())
    private val resolveCancelled = AtomicBoolean(false)

    private var currentLeague = "home"
    private val queuedGames = LinkedHashMap<String, GameInfo>()
    private var activeClutchAlert: ClutchAlert? = null
    private val dismissedClutchIds = HashSet<String>()
    private var cachedIconUrls: List<String> = emptyList()
    private var cachedAssetIcons: List<String> = emptyList()
    private var loadingSpinnerPicturesEnabled = true
    private var currentGames: List<GameInfo> = emptyList()
    private var renderedLeague: String? = null
    private var heroGameId: String? = null
    private var lastFocusedGameId: String? = null
    private var pendingFocus = true

    private lateinit var serverStatusText: TextView
    private lateinit var errorBanner: TextView
    private lateinit var emptyState: TextView
    private lateinit var queueBar: View
    private lateinit var queueLabel: TextView
    private lateinit var clutchToast: View
    private lateinit var clutchText: TextView
    private lateinit var loadingOverlay: View
    private lateinit var loadingIcon: ImageView
    private lateinit var loadingSpinner: View
    private lateinit var loadingMessage: TextView
    private lateinit var tabHome: Button
    private lateinit var tabNba: Button
    private lateinit var tabNfl: Button
    private lateinit var gamesGrid: RecyclerView

    private lateinit var heroPanel: LinearLayout
    private lateinit var heroLeague: TextView
    private lateinit var heroStatus: TextView
    private lateinit var heroSeries: TextView
    private lateinit var heroTitle: TextView
    private lateinit var heroDetail: TextView
    private lateinit var heroArt: LinearLayout
    private lateinit var heroAwayLogo: ImageView
    private lateinit var heroAwayFallback: TextView
    private lateinit var heroVs: TextView
    private lateinit var heroHomeLogo: ImageView
    private lateinit var heroHomeFallback: TextView

    private val refreshRunnable = object : Runnable {
        override fun run() {
            if (loadingOverlay.visibility != View.VISIBLE) {
                loadScoreboard(forceRefresh = false)
            }
            ui.postDelayed(this, 20_000L)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        prefs = Prefs(this)
        api = ApiClient(prefs)
        localScoreboard = LocalScoreboardClient(api.http)
        localSources = LocalSourceStore(this, api.http)
        localResolver = LocalStreamResolver(this, api.http, localSources, prefs)
        localWillblock = LocalWillblockDetector(this, api.http)

        serverStatusText = findViewById(R.id.serverStatusText)
        errorBanner = findViewById(R.id.errorBanner)
        emptyState = findViewById(R.id.emptyState)
        queueBar = findViewById(R.id.queueBar)
        queueLabel = findViewById(R.id.queueLabel)
        clutchToast = findViewById(R.id.clutchToast)
        clutchText = findViewById(R.id.clutchText)
        loadingOverlay = findViewById(R.id.loadingOverlay)
        loadingIcon = findViewById(R.id.loadingIcon)
        loadingSpinner = findViewById(R.id.loadingSpinner)
        loadingMessage = findViewById(R.id.loadingMessage)
        tabHome = findViewById(R.id.tabHome)
        tabNba = findViewById(R.id.tabNba)
        tabNfl = findViewById(R.id.tabNfl)

        heroPanel = findViewById(R.id.heroPanel)
        heroLeague = findViewById(R.id.heroLeague)
        heroStatus = findViewById(R.id.heroStatus)
        heroSeries = findViewById(R.id.heroSeries)
        heroTitle = findViewById(R.id.heroTitle)
        heroDetail = findViewById(R.id.heroDetail)
        heroArt = findViewById(R.id.heroArt)
        heroAwayLogo = findViewById(R.id.heroAwayLogo)
        heroAwayFallback = findViewById(R.id.heroAwayFallback)
        heroVs = findViewById(R.id.heroVs)
        heroHomeLogo = findViewById(R.id.heroHomeLogo)
        heroHomeFallback = findViewById(R.id.heroHomeFallback)

        gamesGrid = findViewById(R.id.gamesGrid)
        gamesGrid.layoutManager = GridLayoutManager(this, 3)
        gamesGrid.setHasFixedSize(false)
        adapter = GameAdapter(
            onWatchGame = { game -> resolveAndLaunch(listOf(game)) },
            onToggleQueue = { game -> toggleQueue(game) },
            onGameFocused = { game ->
                lastFocusedGameId = game.gameId
                updateHero(game)
            }
        )
        gamesGrid.adapter = adapter

        tabHome.setOnClickListener { switchLeague("home") }
        tabNba.setOnClickListener { switchLeague("nba") }
        tabNfl.setOnClickListener { switchLeague("nfl") }
        findViewById<Button>(R.id.btnMoreSports).setOnClickListener {
            val sports = arrayOf("Big Events", "Futbol", "NCAA Men's Basketball", "NCAA Women's Basketball", "NCAA Football", "Golf", "UFC / MMA", "NHL", "MLB", "Tennis", "Formula 1")
            val ids = arrayOf("big-events", "soccer", "ncaam", "ncaaw", "ncaaf", "golf", "mma", "nhl", "mlb", "tennis", "racing")
            androidx.appcompat.app.AlertDialog.Builder(this).setTitle("Sports")
                .setItems(sports) { _, index -> switchLeague(ids[index]) }.show()
        }
        findViewById<Button>(R.id.btnSettings).setOnClickListener { openSettings() }
        findViewById<Button>(R.id.btnClearQueue).setOnClickListener {
            queuedGames.clear()
            updateQueueBar()
        }
        findViewById<Button>(R.id.btnLaunchQueue).setOnClickListener {
            if (queuedGames.isNotEmpty()) {
                val list = ArrayList(queuedGames.values)
                queuedGames.clear()
                updateQueueBar()
                resolveAndLaunch(list)
            }
        }
        findViewById<Button>(R.id.btnClutchWatch).setOnClickListener {
            val alert = activeClutchAlert ?: return@setOnClickListener
            clutchToast.visibility = View.GONE
            resolveAndLaunch(listOf(alert.game))
        }
        findViewById<Button>(R.id.btnClutchDismiss).setOnClickListener {
            activeClutchAlert?.let { dismissedClutchIds.add("${it.game.gameId}:${it.phase}") }
            activeClutchAlert = null
            clutchToast.visibility = View.GONE
        }

        updateTabVisuals()
        heroPanel.visibility = View.GONE

        if (!prefs.standaloneMode && !prefs.configured) {
            openSettings()
        }
    }

    override fun onResume() {
        super.onResume()
        pendingFocus = true
        checkServerHealth()
        loadScoreboard(forceRefresh = false)
        startSse()
        ui.removeCallbacks(refreshRunnable)
        ui.postDelayed(refreshRunnable, 20_000L)
    }

    override fun onPause() {
        super.onPause()
        ui.removeCallbacks(refreshRunnable)
        stopSse()
    }

    override fun onDestroy() {
        super.onDestroy()
        stopSse()
        localWillblock.close()
        bg.shutdownNow()
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK && loadingOverlay.visibility == View.VISIBLE) {
            resolveCancelled.set(true)
            hideLoading()
            return true
        }
        if (keyCode == KeyEvent.KEYCODE_MENU) {
            openSettings()
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    private fun openSettings() {
        startActivity(Intent(this, SettingsActivity::class.java))
    }

    private fun switchLeague(league: String) {
        if (currentLeague == league) return
        currentLeague = league
        pendingFocus = false
        updateTabVisuals()
        loadScoreboard(forceRefresh = false)
    }

    private fun leagueLabel(league: String): String = when (league.lowercase()) {
        "home" -> "HOME"
        "nba" -> "NBA"
        "nfl" -> "NFL"
        "soccer" -> "FUTBOL"
        "ncaam" -> "NCAA MBB"
        "ncaaw" -> "NCAA WBB"
        "ncaaf" -> "NCAA FB"
        "nhl" -> "NHL"
        "mlb" -> "MLB"
        "golf" -> "GOLF"
        "mma" -> "UFC / MMA"
        "tennis" -> "TENNIS"
        "racing" -> "F1"
        "big-events" -> "BIG EVENTS"
        else -> league.replace('-', ' ').uppercase()
    }

    private fun updateTabVisuals() {
        tabHome.isSelected = currentLeague == "home"
        tabNba.isSelected = currentLeague == "nba"
        tabNfl.isSelected = currentLeague == "nfl"
        findViewById<Button>(R.id.btnMoreSports).apply {
            isSelected = currentLeague != "home" && currentLeague != "nba" && currentLeague != "nfl"
            text = if (isSelected) when (currentLeague) {
                "big-events" -> "Big Events"
                "soccer" -> "Futbol"
                "ncaam" -> "NCAA MBB"
                "ncaaw" -> "NCAA WBB"
                "ncaaf" -> "NCAA FB"
                "golf" -> "Golf"
                "mma" -> "UFC / MMA"
                "nhl" -> "NHL"
                "mlb" -> "MLB"
                "tennis" -> "Tennis"
                "racing" -> "F1"
                else -> currentLeague.replace('-', ' ').uppercase()
            } else "Sports"
        }
    }

    private fun hueFor(text: String, offset: Float): Float {
        var hash = 0
        for (ch in text.uppercase()) {
            hash = hash * 31 + ch.code
        }
        return (((hash and 0x7fffffff) % 360) + offset) % 360f
    }

    private fun hslColor(hue: Float, saturation: Float, lightness: Float): Int =
        Color.HSVToColor(floatArrayOf(((hue % 360f) + 360f) % 360f, saturation.coerceIn(0f, 1f), lightness.coerceIn(0f, 1f)))

    private fun updateHero(game: GameInfo?) {
        if (game == null) {
            heroPanel.visibility = View.GONE
            heroGameId = null
            return
        }
        heroGameId = game.gameId
        heroPanel.visibility = View.VISIBLE

        val away = game.awayTeam
        val home = game.homeTeam
        val hueA = hueFor(away.tricode.ifBlank { game.league }, 0f)
        val hueB = hueFor(home.tricode.ifBlank { game.league }, 140f)
        val density = resources.displayMetrics.density
        val heroBg = GradientDrawable(
            GradientDrawable.Orientation.TL_BR,
            intArrayOf(
                hslColor(hueA, 0.5f, 0.19f),
                Color.rgb(14, 14, 18),
                hslColor(hueB, 0.68f, 0.34f)
            )
        ).apply {
            cornerRadius = 24f * density
            setStroke((1f * density).toInt().coerceAtLeast(1), 0x1AFFFFFF)
        }
        heroPanel.background = heroBg

        heroLeague.text = leagueLabel(game.league)

        val statusLabel = displayStatusLabel(game)
        when (game.status) {
            "live" -> {
                heroStatus.setBackgroundResource(R.drawable.badge_live)
                heroStatus.setTextColor(Color.parseColor("#FF6961"))
                heroStatus.text = "\u25CF ${statusLabel.uppercase()}"
            }
            "final" -> {
                heroStatus.setBackgroundResource(R.drawable.badge_final)
                heroStatus.setTextColor(Color.parseColor("#A1A1A6"))
                heroStatus.text = statusLabel.uppercase()
            }
            else -> {
                heroStatus.setBackgroundResource(R.drawable.badge_upcoming)
                heroStatus.setTextColor(Color.parseColor("#64A8FF"))
                heroStatus.text = statusLabel.uppercase()
            }
        }

        if (game.seriesText.isNotBlank()) {
            heroSeries.text = game.seriesText
            heroSeries.visibility = View.VISIBLE
        } else {
            heroSeries.visibility = View.GONE
        }

        val detailParts = ArrayList<String>()
        if (game.eventOnly) {
            heroTitle.text = game.eventName.ifBlank { "Featured Event" }
            if (game.seriesText.isNotBlank()) detailParts.add(game.seriesText)
            if (game.arena.isNotBlank()) detailParts.add(game.arena)
            if (game.status == "upcoming" && statusLabel.isNotBlank()) detailParts.add(statusLabel)
            heroArt.visibility = View.GONE
        } else {
            heroTitle.text = "${away.shortName()} vs ${home.shortName()}"
            if (game.status == "live" || game.status == "final") {
                detailParts.add("${TeamLogoLoader.teamCode(away)} ${away.score} - ${TeamLogoLoader.teamCode(home)} ${home.score}")
            }
            if (away.record.isNotBlank() && home.record.isNotBlank()) {
                detailParts.add("${TeamLogoLoader.teamCode(away)} ${away.record}  \u2022  ${TeamLogoLoader.teamCode(home)} ${home.record}")
            }
            if (game.arena.isNotBlank()) detailParts.add(game.arena)
            if (game.status == "upcoming" && statusLabel.isNotBlank()) detailParts.add(statusLabel)

            heroArt.visibility = View.VISIBLE
            heroVs.text = if (game.status == "live" || game.status == "final") "${away.score}-${home.score}" else "VS"
            TeamLogoLoader.load(heroAwayLogo, heroAwayFallback, away.logoUrl, TeamLogoLoader.teamMonogram(away))
            TeamLogoLoader.load(heroHomeLogo, heroHomeFallback, home.logoUrl, TeamLogoLoader.teamMonogram(home))
        }
        if (detailParts.isEmpty()) {
            heroDetail.visibility = View.GONE
        } else {
            heroDetail.text = detailParts.joinToString("  \u2022  ")
            heroDetail.visibility = View.VISIBLE
        }
    }

    private fun focusGameCard(gameId: String, attempt: Int = 0) {
        val position = adapter.positionOf(gameId)
        if (position < 0) return
        gamesGrid.post {
            if (position == 0) gamesGrid.scrollToPosition(0) else gamesGrid.smoothScrollToPosition(position)
            val focusNow = {
                val holder = gamesGrid.findViewHolderForAdapterPosition(position)
                if (holder != null) {
                    holder.itemView.requestFocus()
                    true
                } else {
                    false
                }
            }
            if (!focusNow() && attempt < 6) {
                gamesGrid.postDelayed({ focusGameCard(gameId, attempt + 1) }, 120L)
            }
        }
    }

    private fun startSse() {
        stopSse()
        if (prefs.standaloneMode) return
        sseClient = SseClient(prefs) { alert ->
            if (alert == null) return@SseClient
            val key = "${alert.game.gameId}:${alert.phase}"
            if (dismissedClutchIds.contains(key)) return@SseClient
            ui.post {
                activeClutchAlert = alert
                val g = alert.game
                val phaseLabel = if (alert.phase == "ot") "OT" else "CLUTCH"
                clutchText.text = "$phaseLabel: ${g.awayTeam.tricode} ${g.awayTeam.score} - ${g.homeTeam.score} ${g.homeTeam.tricode} (${g.statusLabel})"
                clutchToast.visibility = View.VISIBLE
            }
        }.also { it.start() }
    }

    private fun stopSse() {
        sseClient?.stop()
        sseClient = null
    }

    private fun checkServerHealth() {
        if (prefs.standaloneMode) {
            bg.execute {
                val sources = localSources.getAllEnabledSources(prefs, allowCatalogFetch = true)
                val hasWb = localWillblock.isBundledModelAvailable("nba")
                val assetIcons = try {
                    assets.list("loading_icons")?.filter { it.endsWith(".png", true) }.orEmpty()
                } catch (_: Exception) {
                    emptyList()
                }
                ui.post {
                    loadingSpinnerPicturesEnabled = prefs.loadingSpinnersEnabled
                    cachedAssetIcons = if (loadingSpinnerPicturesEnabled) assetIcons else emptyList()
                    val wb = if (hasWb && prefs.willblockEnabled) " \u2022 Willblock ON" else ""
                    serverStatusText.text = "Standalone \u2022 ${sources.size} sources$wb"
                }
            }
            return
        }
        bg.execute {
            val health = api.health()
            if (cachedIconUrls.isEmpty() && health.ok) {
                cachedIconUrls = api.fetchLoadingIcons()
            }
            ui.post {
                loadingSpinnerPicturesEnabled = health.loadingSpinnerPicturesEnabled
                if (!loadingSpinnerPicturesEnabled) cachedIconUrls = emptyList()
                if (health.ok) {
                    val wb = if (health.hasWillblock) " \u2022 Willblock ON" else ""
                    serverStatusText.text = "Connected \u2022 ${health.latencyMs}ms$wb"
                } else {
                    serverStatusText.text = "Offline: ${health.error}"
                }
            }
        }
    }

    private fun loadScoreboard(forceRefresh: Boolean) {
        val requestedLeague = currentLeague
        val standalone = prefs.standaloneMode
        bg.execute {
            val (games, error) = if (standalone) {
                localScoreboard.fetchScoreboard(requestedLeague, forceRefresh)
            } else {
                api.fetchScoreboard(requestedLeague, forceRefresh)
            }
            val clutchAlert = if (standalone) {
                localScoreboard.checkClutchGames().firstOrNull { !dismissedClutchIds.contains("${it.game.gameId}:${it.phase}") }
            } else null
            ui.post {
                if (requestedLeague != currentLeague) return@post
                if (error != null) {
                    errorBanner.text = if (standalone) {
                        "Scoreboard error: $error"
                    } else {
                        "Home server error: $error (press Menu to configure)"
                    }
                    errorBanner.visibility = View.VISIBLE
                } else {
                    errorBanner.visibility = View.GONE
                }
                if (clutchAlert != null) {
                    activeClutchAlert = clutchAlert
                    val g = clutchAlert.game
                    val phaseLabel = if (clutchAlert.phase == "ot") "OT" else "CLUTCH"
                    clutchText.text = "$phaseLabel: ${g.awayTeam.tricode} ${g.awayTeam.score} - ${g.homeTeam.score} ${g.homeTeam.tricode} (${g.statusLabel})"
                    clutchToast.visibility = View.VISIBLE
                }
                emptyState.visibility = if (games.isEmpty() && error == null) View.VISIBLE else View.GONE
                val gamesChanged = renderedLeague != requestedLeague || games != currentGames
                if (gamesChanged) {
                    val keepFocusedGameId = if (gamesGrid.hasFocus()) lastFocusedGameId else null
                    renderedLeague = requestedLeague
                    currentGames = games
                    adapter.submit(games, queuedGames.keys)
                    if (games.isEmpty()) {
                        updateHero(null)
                        return@post
                    }
                    val heroGame = games.firstOrNull { it.gameId == lastFocusedGameId } ?: games.first()
                    updateHero(heroGame)
                    if (pendingFocus) {
                        pendingFocus = false
                        focusGameCard(heroGame.gameId)
                    } else if (keepFocusedGameId != null && games.any { it.gameId == keepFocusedGameId }) {
                        focusGameCard(keepFocusedGameId)
                    }
                } else if (pendingFocus && games.isNotEmpty()) {
                    pendingFocus = false
                    val heroGame = games.firstOrNull { it.gameId == lastFocusedGameId } ?: games.first()
                    focusGameCard(heroGame.gameId)
                }
            }
        }
    }

    private fun toggleQueue(game: GameInfo) {
        if (queuedGames.containsKey(game.gameId)) {
            queuedGames.remove(game.gameId)
        } else {
            if (queuedGames.size >= 4) {
                Toast.makeText(this, "Multistream supports up to 4 games", Toast.LENGTH_SHORT).show()
                return
            }
            queuedGames[game.gameId] = game
        }
        updateQueueBar()
    }

    private fun updateQueueBar() {
        adapter.updateQueue(queuedGames.keys)
        if (queuedGames.isEmpty()) {
            queueBar.visibility = View.GONE
        } else {
            val names = queuedGames.values.joinToString("  \u2022  ") { it.shortMatchup() }
            queueLabel.text = "Multistream (${queuedGames.size}/4): $names"
            queueBar.visibility = View.VISIBLE
        }
    }

    private fun showLoading(message: String) {
        loadingMessage.text = message
        loadingOverlay.visibility = View.VISIBLE
        loadingIcon.clearAnimation()
        loadingIcon.setImageDrawable(null)
        val showSpinnerPictures = loadingSpinnerPicturesEnabled
        loadingIcon.visibility = if (showSpinnerPictures) View.VISIBLE else View.GONE
        loadingSpinner.visibility = View.GONE

        if (showSpinnerPictures && prefs.standaloneMode && cachedAssetIcons.isNotEmpty()) {
            val iconName = cachedAssetIcons.random()
            bg.execute {
                try {
                    val bmp = assets.open("loading_icons/$iconName").use { BitmapFactory.decodeStream(it) }
                    if (bmp != null) {
                        ui.post {
                            loadingIcon.setImageBitmap(bmp)
                            val spin = RotateAnimation(
                                0f, 360f,
                                Animation.RELATIVE_TO_SELF, 0.5f,
                                Animation.RELATIVE_TO_SELF, 0.5f
                            ).apply {
                                duration = 1600L
                                repeatCount = Animation.INFINITE
                                interpolator = LinearInterpolator()
                            }
                            loadingIcon.startAnimation(spin)
                        }
                    }
                } catch (_: Exception) {
                }
            }
        } else if (showSpinnerPictures && cachedIconUrls.isNotEmpty()) {
            val url = cachedIconUrls.random()
            bg.execute {
                try {
                    val req = Request.Builder().url(url).get().build()
                    api.http.newCall(req).execute().use { res ->
                        val bytes = res.body?.bytes()
                        if (res.isSuccessful && bytes != null) {
                            val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                            if (bmp != null) {
                                ui.post {
                                    loadingIcon.setImageBitmap(bmp)
                                    val spin = RotateAnimation(
                                        0f, 360f,
                                        Animation.RELATIVE_TO_SELF, 0.5f,
                                        Animation.RELATIVE_TO_SELF, 0.5f
                                    ).apply {
                                        duration = 1600L
                                        repeatCount = Animation.INFINITE
                                        interpolator = LinearInterpolator()
                                    }
                                    loadingIcon.startAnimation(spin)
                                }
                            }
                        }
                    }
                } catch (_: Exception) {
                    // Spinner remains visible
                }
            }
        }
    }

    private fun hideLoading() {
        loadingIcon.clearAnimation()
        loadingOverlay.visibility = View.GONE
    }

    private fun resolveAndLaunch(games: List<GameInfo>) {
        if (games.isEmpty()) return
        resolveCancelled.set(false)
        val standalone = prefs.standaloneMode
        showLoading(if (standalone) "Finding best stream for ${games[0].shortMatchup()}\u2026" else "Resolving ${games[0].shortMatchup()} on home server\u2026")

        bg.execute {
            val payloads = ArrayList<StreamSlotPayload>()
            val errors = ArrayList<String>()

            for ((idx, game) in games.withIndex()) {
                if (resolveCancelled.get()) return@execute
                ui.post {
                    loadingMessage.text = "Finding stream ${idx + 1}/${games.size}: ${game.shortMatchup()}\u2026"
                }
                val resolution = if (standalone) {
                    localResolver.resolveGame(game, maxResults = 5, cancelled = resolveCancelled) { progress ->
                        ui.post {
                            if (!resolveCancelled.get()) {
                                loadingMessage.text = if (games.size > 1) {
                                    "(${idx + 1}/${games.size} ${game.shortMatchup()}) $progress"
                                } else {
                                    "${game.shortMatchup()}: $progress"
                                }
                            }
                        }
                    }
                } else {
                    api.resolveGame(game, maxResults = 5)
                }
                val candidates = resolution.candidates
                if (resolution.diagnosticsJson.isNotBlank()) {
                    prefs.lastStreamDiagnostic = resolution.diagnosticsJson
                    saveDiagnosticReportToFiles(this, resolution.diagnosticsJson, includeTimestampedDownload = false)
                    if (candidates.isEmpty()) {
                        Log.e("WillStreamDiag", resolution.diagnosticsJson)
                    } else {
                        Log.i("WillStreamDiag", "Resolved ${game.shortMatchup()} (${candidates.size} candidate(s)); diagnostics saved")
                    }
                }
                if (candidates.isNotEmpty()) {
                    payloads.add(
                        StreamSlotPayload(
                            gameId = game.gameId,
                            league = game.league,
                            title = game.shortMatchup(),
                            keywords = game.searchKeywords(),
                            isNba = game.league == "nba" || candidates[0].isNba,
                            candidates = candidates
                        )
                    )
                } else {
                    val report = resolution.diagnosticsJson.ifBlank {
                        JSONObject()
                            .put("schemaVersion", 1)
                            .put("platform", "android-tv")
                            .put("stage", "tv-resolve")
                            .put("outcome", "no-candidates")
                            .put("game", game.shortMatchup())
                            .put("error", resolution.error ?: "Not found")
                            .toString(2)
                    }
                    if (resolution.diagnosticsJson.isBlank()) {
                        prefs.lastStreamDiagnostic = report
                        Log.e("WillStreamDiag", report)
                    }
                    if (!standalone) api.reportStreamDiagnostic(report)
                    errors.add("${game.shortMatchup()}: ${resolution.error ?: "Not found"} (details saved in Settings > Diagnostics)")
                }
            }

            if (resolveCancelled.get()) return@execute
            ui.post {
                hideLoading()
                if (payloads.isEmpty()) {
                    errorBanner.text = errors.joinToString(" | ").ifBlank { "No playable streams found." }
                    errorBanner.visibility = View.VISIBLE
                    return@post
                }
                val intent = Intent(this, PlayerActivity::class.java).apply {
                    putExtra(PlayerActivity.EXTRA_SLOTS, payloads)
                }
                startActivity(intent)
            }
        }
    }
}
