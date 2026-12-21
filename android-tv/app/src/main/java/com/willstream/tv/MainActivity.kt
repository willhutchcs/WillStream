package com.willstream.tv

import android.content.Intent
import android.graphics.BitmapFactory
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import android.view.View
import android.view.animation.Animation
import android.view.animation.LinearInterpolator
import android.view.animation.RotateAnimation
import android.widget.Button
import android.widget.ImageView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.RecyclerView
import okhttp3.Request
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : AppCompatActivity() {

    private lateinit var prefs: Prefs
    private lateinit var api: ApiClient
    private lateinit var adapter: GameAdapter
    private var sseClient: SseClient? = null

    private val bg = Executors.newCachedThreadPool()
    private val ui = Handler(Looper.getMainLooper())
    private val resolveCancelled = AtomicBoolean(false)

    private var currentLeague = "nba"
    private val queuedGames = LinkedHashMap<String, GameInfo>()
    private var activeClutchAlert: ClutchAlert? = null
    private val dismissedClutchIds = HashSet<String>()
    private var cachedIconUrls: List<String> = emptyList()

    private lateinit var serverStatusText: TextView
    private lateinit var errorBanner: TextView
    private lateinit var emptyState: TextView
    private lateinit var queueBar: View
    private lateinit var queueLabel: TextView
    private lateinit var clutchToast: View
    private lateinit var clutchText: TextView
    private lateinit var loadingOverlay: View
    private lateinit var loadingIcon: ImageView
    private lateinit var loadingMessage: TextView
    private lateinit var tabNba: Button
    private lateinit var tabNfl: Button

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

        serverStatusText = findViewById(R.id.serverStatusText)
        errorBanner = findViewById(R.id.errorBanner)
        emptyState = findViewById(R.id.emptyState)
        queueBar = findViewById(R.id.queueBar)
        queueLabel = findViewById(R.id.queueLabel)
        clutchToast = findViewById(R.id.clutchToast)
        clutchText = findViewById(R.id.clutchText)
        loadingOverlay = findViewById(R.id.loadingOverlay)
        loadingIcon = findViewById(R.id.loadingIcon)
        loadingMessage = findViewById(R.id.loadingMessage)
        tabNba = findViewById(R.id.tabNba)
        tabNfl = findViewById(R.id.tabNfl)

        val grid: RecyclerView = findViewById(R.id.gamesGrid)
        grid.layoutManager = GridLayoutManager(this, 3)
        adapter = GameAdapter(
            onWatchGame = { game -> resolveAndLaunch(listOf(game)) },
            onToggleQueue = { game -> toggleQueue(game) }
        )
        grid.adapter = adapter

        tabNba.setOnClickListener { switchLeague("nba") }
        tabNfl.setOnClickListener { switchLeague("nfl") }
        findViewById<Button>(R.id.btnRefresh).setOnClickListener { loadScoreboard(forceRefresh = true) }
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

        if (!prefs.configured) {
            openSettings()
        }
    }

    override fun onResume() {
        super.onResume()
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
        updateTabVisuals()
        loadScoreboard(forceRefresh = false)
    }

    private fun updateTabVisuals() {
        tabNba.isSelected = currentLeague == "nba"
        tabNfl.isSelected = currentLeague == "nfl"
    }

    private fun startSse() {
        stopSse()
        sseClient = SseClient(prefs) { alert ->
            if (alert == null) return@SseClient
            val key = "${alert.game.gameId}:${alert.phase}"
            if (dismissedClutchIds.contains(key)) return@SseClient
            ui.post {
                activeClutchAlert = alert
                val g = alert.game
                val phaseLabel = if (alert.phase == "ot") "OT" else "CLUTCH"
                clutchText.text = "$phaseLabel: ${g.awayTeam.tricode} ${g.awayTeam.score} – ${g.homeTeam.score} ${g.homeTeam.tricode} (${g.statusLabel})"
                clutchToast.visibility = View.VISIBLE
            }
        }.also { it.start() }
    }

    private fun stopSse() {
        sseClient?.stop()
        sseClient = null
    }

    private fun checkServerHealth() {
        bg.execute {
            val health = api.health()
            if (cachedIconUrls.isEmpty() && health.ok) {
                cachedIconUrls = api.fetchLoadingIcons()
            }
            ui.post {
                if (health.ok) {
                    val wb = if (health.hasWillblock) " • Willblock ON" else ""
                    serverStatusText.text = "Connected (${health.latencyMs}ms • ${health.mode}$wb)"
                } else {
                    serverStatusText.text = "Offline: ${health.error}"
                }
            }
        }
    }

    private fun loadScoreboard(forceRefresh: Boolean) {
        bg.execute {
            val (games, error) = api.fetchScoreboard(currentLeague, forceRefresh)
            ui.post {
                if (error != null) {
                    errorBanner.text = "Home server error: $error (press Menu to configure)"
                    errorBanner.visibility = View.VISIBLE
                } else {
                    errorBanner.visibility = View.GONE
                }
                emptyState.visibility = if (games.isEmpty() && error == null) View.VISIBLE else View.GONE
                adapter.submit(games, queuedGames.keys)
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
            val names = queuedGames.values.joinToString("  •  ") { it.shortMatchup() }
            queueLabel.text = "Multistream (${queuedGames.size}/4): $names"
            queueBar.visibility = View.VISIBLE
        }
    }

    private fun showLoading(message: String) {
        loadingMessage.text = message
        loadingOverlay.visibility = View.VISIBLE
        loadingIcon.clearAnimation()
        loadingIcon.setImageDrawable(null)

        if (cachedIconUrls.isNotEmpty()) {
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
        showLoading("Resolving ${games[0].shortMatchup()} on home server…")

        bg.execute {
            val payloads = ArrayList<StreamSlotPayload>()
            val errors = ArrayList<String>()

            for ((idx, game) in games.withIndex()) {
                if (resolveCancelled.get()) return@execute
                ui.post {
                    loadingMessage.text = "Finding stream ${idx + 1}/${games.size}: ${game.shortMatchup()}…"
                }
                val (candidates, err) = api.resolveGame(game, maxResults = 5)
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
                    errors.add("${game.shortMatchup()}: ${err ?: "Not found"}")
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
