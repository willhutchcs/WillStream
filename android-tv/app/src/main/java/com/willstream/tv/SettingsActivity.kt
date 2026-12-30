package com.willstream.tv

import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.KeyEvent
import android.view.View
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import java.io.File
import java.io.FileInputStream
import java.util.concurrent.Executors

class SettingsActivity : AppCompatActivity() {

    private lateinit var prefs: Prefs
    private lateinit var api: ApiClient
    private lateinit var updateStatusText: TextView
    private lateinit var checkUpdateButton: Button
    private lateinit var installUpdateButton: Button
    private val bg = Executors.newSingleThreadExecutor()
    private val ui = Handler(Looper.getMainLooper())
    private var availableUpdate: TvAppUpdate? = null
    private var downloadedUpdate: File? = null
    private var waitingForInstallPermission = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_settings)

        prefs = Prefs(this)
        api = ApiClient(prefs)

        val chkStandaloneMode: CheckBox = findViewById(R.id.chkStandaloneMode)
        val chkAutoCatalog: CheckBox = findViewById(R.id.chkAutoCatalog)
        val chkLoadingSpinners: CheckBox = findViewById(R.id.chkLoadingSpinners)
        val inputCustomSources: EditText = findViewById(R.id.inputCustomSources)
        val btnRefreshCatalog: Button = findViewById(R.id.btnRefreshCatalog)
        val catalogStatusText: TextView = findViewById(R.id.catalogStatusText)
        val inputUrl: EditText = findViewById(R.id.inputServerUrl)
        val inputToken: EditText = findViewById(R.id.inputToken)
        val testResult: TextView = findViewById(R.id.testResultText)
        val chkWillblock: CheckBox = findViewById(R.id.chkWillblock)
        val chkWillblockMusic: CheckBox = findViewById(R.id.chkWillblockMusic)
        val chkAutoFallback: CheckBox = findViewById(R.id.chkAutoFallback)
        val inputGithubUpdateToken: EditText = findViewById(R.id.inputGithubUpdateToken)
        updateStatusText = findViewById(R.id.updateStatusText)
        checkUpdateButton = findViewById(R.id.btnCheckForUpdates)
        installUpdateButton = findViewById(R.id.btnInstallUpdate)
        val btnTestConnection: Button = findViewById(R.id.btnTestConnection)
        val btnViewDiagnostics: Button = findViewById(R.id.btnViewDiagnostics)
        val btnSave: Button = findViewById(R.id.btnSave)
        val btnCancel: Button = findViewById(R.id.btnCancel)

        chkStandaloneMode.isChecked = prefs.standaloneMode
        chkAutoCatalog.isChecked = prefs.autoCatalogEnabled
        chkLoadingSpinners.isChecked = prefs.loadingSpinnersEnabled
        inputCustomSources.setText(prefs.customSourcesText)
        inputUrl.setText(prefs.serverUrl)
        inputToken.setText(prefs.token)
        inputGithubUpdateToken.setText(prefs.githubUpdateToken)
        chkWillblock.isChecked = prefs.willblockEnabled
        chkWillblockMusic.isChecked = prefs.willblockMusicEnabled
        chkAutoFallback.isChecked = prefs.autoFallbackEnabled
        updateStatusText.text = getString(R.string.updates_current_version, BuildConfig.VERSION_NAME)
        installUpdateButton.visibility = View.GONE
        btnViewDiagnostics.setOnClickListener {
            showStreamDiagnostics(prefs.lastStreamDiagnostic)
        }

        checkUpdateButton.setOnClickListener {
            prefs.githubUpdateToken = inputGithubUpdateToken.text.toString()
            checkForUpdates()
        }
        installUpdateButton.setOnClickListener { downloadOrInstallUpdate() }

        btnRefreshCatalog.setOnClickListener {
            prefs.autoCatalogEnabled = chkAutoCatalog.isChecked
            prefs.customSourcesText = inputCustomSources.text.toString()
            catalogStatusText.text = "Refreshing catalog\u2026"
            bg.execute {
                val store = LocalSourceStore(this, api.http)
                store.clearCatalogCache()
                val all = store.getAllEnabledSources(prefs, allowCatalogFetch = true)
                ui.post {
                    catalogStatusText.text = "${all.size} enabled source(s) ready"
                }
            }
        }

        btnTestConnection.setOnClickListener {
            val url = inputUrl.text.toString().trim()
            val tok = inputToken.text.toString().trim()
            testResult.text = "Testing connection…"
            bg.execute {
                val res = api.health(overrideUrl = url, overrideToken = tok)
                ui.post {
                    testResult.text = if (res.ok) {
                        "OK (${res.latencyMs}ms) • ${res.mode} • Sources: ${res.sourcesCount} • Willblock: ${if (res.hasWillblock) "ON" else "OFF"}"
                    } else {
                        "Failed: ${res.error}"
                    }
                }
            }
        }

        btnSave.setOnClickListener {
            prefs.standaloneMode = chkStandaloneMode.isChecked
            prefs.autoCatalogEnabled = chkAutoCatalog.isChecked
            prefs.loadingSpinnersEnabled = chkLoadingSpinners.isChecked
            prefs.customSourcesText = inputCustomSources.text.toString()
            prefs.serverUrl = inputUrl.text.toString().trim().ifEmpty { getString(R.string.default_server_url) }
            prefs.token = inputToken.text.toString().trim()
            prefs.githubUpdateToken = inputGithubUpdateToken.text.toString()
            prefs.willblockEnabled = chkWillblock.isChecked
            prefs.willblockMusicEnabled = chkWillblockMusic.isChecked
            prefs.autoFallbackEnabled = chkAutoFallback.isChecked
            prefs.configured = true
            finish()
        }

        btnCancel.setOnClickListener { finish() }

        // TV EditTexts consume D-pad up/down for cursor movement; route those keys
        // explicitly so remote users can move between fields and buttons.
        fun bindVerticalFocus(edit: EditText, up: View?, down: View?) {
            edit.setOnKeyListener { _, keyCode, event ->
                if (event.action == KeyEvent.ACTION_DOWN) {
                    when (keyCode) {
                        KeyEvent.KEYCODE_DPAD_UP -> {
                            if (up != null) {
                                up.requestFocus()
                                true
                            } else false
                        }
                        KeyEvent.KEYCODE_DPAD_DOWN -> {
                            if (down != null) {
                                down.requestFocus()
                                true
                            } else false
                        }
                        else -> false
                    }
                } else false
            }
        }
        bindVerticalFocus(inputCustomSources, chkLoadingSpinners, btnRefreshCatalog)
        bindVerticalFocus(inputUrl, btnRefreshCatalog, inputToken)
        bindVerticalFocus(inputToken, inputUrl, btnTestConnection)
        bindVerticalFocus(inputGithubUpdateToken, btnTestConnection, checkUpdateButton)

        inputUrl.post {
            if (!isFinishing && !isDestroyed) {
                if (prefs.standaloneMode) chkStandaloneMode.requestFocus() else inputUrl.requestFocus()
            }
        }
    }

    private fun checkForUpdates() {
        val accessToken = prefs.githubUpdateToken
        checkUpdateButton.isEnabled = false
        installUpdateButton.visibility = View.GONE
        updateStatusText.text = getString(R.string.updates_checking)
        availableUpdate = null
        downloadedUpdate = null

        bg.execute {
            try {
                val result = GitHubAppUpdater.checkForUpdate(
                    currentVersion = BuildConfig.VERSION_NAME,
                    expectedAssetName = BuildConfig.UPDATE_ASSET_NAME,
                    accessToken = accessToken,
                )
                ui.post {
                    if (isFinishing || isDestroyed) return@post
                    checkUpdateButton.isEnabled = true
                    when (result) {
                        is UpdateCheckResult.Available -> {
                            availableUpdate = result.update
                            updateStatusText.text = getString(R.string.updates_available, result.update.versionName)
                            installUpdateButton.text = getString(R.string.updates_download_install)
                            installUpdateButton.visibility = View.VISIBLE
                        }
                        is UpdateCheckResult.UpToDate -> {
                            updateStatusText.text = getString(R.string.updates_no_update, BuildConfig.VERSION_NAME)
                        }
                        is UpdateCheckResult.MissingBuildAsset -> {
                            updateStatusText.text = getString(
                                R.string.updates_missing_asset,
                                result.versionName,
                                result.assetName,
                            )
                        }
                        UpdateCheckResult.NoRelease -> {
                            updateStatusText.text = getString(R.string.updates_no_release)
                        }
                    }
                }
            } catch (error: Exception) {
                ui.post {
                    if (isFinishing || isDestroyed) return@post
                    checkUpdateButton.isEnabled = true
                    updateStatusText.text = getString(
                        R.string.updates_error,
                        error.message ?: error.javaClass.simpleName,
                    )
                }
            }
        }
    }

    private fun downloadOrInstallUpdate() {
        val cached = downloadedUpdate
        if (cached?.isFile == true) {
            installDownloadedUpdate(cached)
            return
        }
        val update = availableUpdate ?: return
        val accessToken = prefs.githubUpdateToken

        installUpdateButton.isEnabled = false
        updateStatusText.text = getString(R.string.updates_downloading, 0)
        bg.execute {
            try {
                val apk = GitHubAppUpdater.download(update, cacheDir, accessToken) { progress ->
                    ui.post {
                        if (!isFinishing && !isDestroyed) {
                            updateStatusText.text = getString(R.string.updates_downloading, progress)
                        }
                    }
                }
                ui.post {
                    if (isFinishing || isDestroyed) return@post
                    downloadedUpdate = apk
                    installUpdateButton.isEnabled = true
                    installUpdateButton.text = getString(R.string.updates_install_button)
                    updateStatusText.text = getString(R.string.updates_download_ready)
                    installDownloadedUpdate(apk)
                }
            } catch (error: Exception) {
                ui.post {
                    if (isFinishing || isDestroyed) return@post
                    installUpdateButton.isEnabled = true
                    updateStatusText.text = getString(
                        R.string.updates_error,
                        error.message ?: error.javaClass.simpleName,
                    )
                }
            }
        }
    }

    private fun installDownloadedUpdate(apk: File) {
        if (!apk.isFile || apk.length() == 0L) {
            downloadedUpdate = null
            updateStatusText.text = getString(R.string.updates_error, "The downloaded APK is missing.")
            installUpdateButton.isEnabled = true
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            waitingForInstallPermission = true
            updateStatusText.text = getString(R.string.updates_install_permission)
            try {
                startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:$packageName"),
                    )
                )
            } catch (_: Exception) {
                try {
                    startActivity(
                        Intent(
                            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:$packageName"),
                        )
                    )
                } catch (error: Exception) {
                    waitingForInstallPermission = false
                    updateStatusText.text = getString(
                        R.string.updates_error,
                        error.message ?: "Could not open Android install settings.",
                    )
                }
            }
            return
        }

        stageAndCommitUpdate(apk)
    }

    private fun stageAndCommitUpdate(apk: File) {
        installUpdateButton.isEnabled = false
        updateStatusText.text = getString(R.string.updates_installing)
        bg.execute {
            try {
                val params = android.content.pm.PackageInstaller.SessionParams(
                    android.content.pm.PackageInstaller.SessionParams.MODE_FULL_INSTALL,
                ).apply {
                    setAppPackageName(BuildConfig.APPLICATION_ID)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        setRequireUserAction(android.content.pm.PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
                    }
                }
                val installer = packageManager.packageInstaller
                val sessionId = installer.createSession(params)
                try {
                    installer.openSession(sessionId).use { session ->
                        FileInputStream(apk).use { input ->
                            session.openWrite("base.apk", 0L, apk.length()).use { output ->
                                input.copyTo(output)
                                session.fsync(output)
                            }
                        }
                        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
                        val statusIntent = PendingIntent.getBroadcast(
                            this,
                            sessionId,
                            Intent(this, UpdateInstallReceiver::class.java),
                            pendingFlags,
                        )
                        session.commit(statusIntent.intentSender)
                    }
                    ui.post {
                        if (!isFinishing && !isDestroyed) {
                            installUpdateButton.isEnabled = true
                            updateStatusText.text = getString(R.string.updates_installing)
                        }
                    }
                } catch (error: Exception) {
                    installer.abandonSession(sessionId)
                    throw error
                }
            } catch (error: Exception) {
                ui.post {
                    if (isFinishing || isDestroyed) return@post
                    installUpdateButton.isEnabled = true
                    updateStatusText.text = getString(
                        R.string.updates_error,
                        error.message ?: error.javaClass.simpleName,
                    )
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (!waitingForInstallPermission) return
        waitingForInstallPermission = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && packageManager.canRequestPackageInstalls()) {
            downloadedUpdate?.let { stageAndCommitUpdate(it) }
        } else {
            updateStatusText.text = getString(R.string.updates_permission_missing)
            installUpdateButton.isEnabled = true
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        bg.shutdownNow()
    }
}
