package com.willstream.tv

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
import androidx.core.content.FileProvider
import java.io.File
import java.util.concurrent.Executors

class SettingsActivity : AppCompatActivity() {

    private lateinit var prefs: Prefs
    private lateinit var api: ApiClient
    private lateinit var updateStatusText: TextView
    private lateinit var updateButton: Button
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
        val chkCloudflareDoh: CheckBox = findViewById(R.id.chkCloudflareDoh)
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
        updateButton = findViewById(R.id.btnCheckForUpdates)
        val btnTestConnection: Button = findViewById(R.id.btnTestConnection)
        val btnViewDiagnostics: Button = findViewById(R.id.btnViewDiagnostics)
        val btnSave: Button = findViewById(R.id.btnSave)
        val btnCancel: Button = findViewById(R.id.btnCancel)

        chkStandaloneMode.isChecked = prefs.standaloneMode
        chkAutoCatalog.isChecked = prefs.autoCatalogEnabled
        chkLoadingSpinners.isChecked = prefs.loadingSpinnersEnabled
        chkCloudflareDoh.isChecked = prefs.cloudflareDohEnabled
        inputCustomSources.setText(prefs.customSourcesText)
        inputUrl.setText(prefs.serverUrl)
        inputToken.setText(prefs.token)
        inputGithubUpdateToken.setText(prefs.githubUpdateToken)
        chkWillblock.isChecked = prefs.willblockEnabled
        chkWillblockMusic.isChecked = prefs.willblockMusicEnabled
        chkAutoFallback.isChecked = prefs.autoFallbackEnabled
        updateStatusText.text = getString(R.string.updates_current_version, BuildConfig.VERSION_NAME)
        btnViewDiagnostics.setOnClickListener {
            showStreamDiagnostics(prefs.lastStreamDiagnostic)
        }

        updateButton.setOnClickListener {
            prefs.githubUpdateToken = inputGithubUpdateToken.text.toString()
            startOneButtonUpdate()
        }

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
            prefs.cloudflareDohEnabled = chkCloudflareDoh.isChecked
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
        bindVerticalFocus(inputCustomSources, chkCloudflareDoh, btnRefreshCatalog)
        bindVerticalFocus(inputUrl, btnRefreshCatalog, inputToken)
        bindVerticalFocus(inputToken, inputUrl, btnTestConnection)
        bindVerticalFocus(inputGithubUpdateToken, btnTestConnection, updateButton)

        inputUrl.post {
            if (!isFinishing && !isDestroyed) {
                if (prefs.standaloneMode) chkStandaloneMode.requestFocus() else inputUrl.requestFocus()
            }
        }
        prefetchUpdateAvailability()
    }

    private fun prefetchUpdateAvailability() {
        val accessToken = prefs.githubUpdateToken
        bg.execute {
            try {
                val result = GitHubAppUpdater.checkForUpdate(
                    currentVersion = BuildConfig.VERSION_NAME,
                    expectedAssetName = BuildConfig.UPDATE_ASSET_NAME,
                    accessToken = accessToken,
                )
                ui.post {
                    if (isFinishing || isDestroyed) return@post
                    if (result is UpdateCheckResult.Available) {
                        availableUpdate = result.update
                        updateStatusText.text = getString(R.string.updates_available_ready, result.update.versionName)
                    }
                }
            } catch (_: Exception) {
            }
        }
    }

    private fun startOneButtonUpdate() {
        val cached = downloadedUpdate
        val currentAvailable = availableUpdate
        if (cached?.isFile == true && cached.length() > 0L && currentAvailable != null) {
            installDownloadedUpdate(cached)
            return
        }

        val accessToken = prefs.githubUpdateToken
        updateButton.isEnabled = false
        updateStatusText.text = getString(R.string.updates_checking)
        downloadedUpdate = null

        bg.execute {
            try {
                val updateToInstall: TvAppUpdate? = when (val result = GitHubAppUpdater.checkForUpdate(
                    currentVersion = BuildConfig.VERSION_NAME,
                    expectedAssetName = BuildConfig.UPDATE_ASSET_NAME,
                    accessToken = accessToken,
                )) {
                    is UpdateCheckResult.Available -> result.update
                    is UpdateCheckResult.UpToDate -> {
                        ui.post {
                            if (isFinishing || isDestroyed) return@post
                            updateButton.isEnabled = true
                            updateStatusText.text = getString(R.string.updates_no_update, BuildConfig.VERSION_NAME)
                        }
                        null
                    }
                    is UpdateCheckResult.MissingBuildAsset -> {
                        ui.post {
                            if (isFinishing || isDestroyed) return@post
                            updateButton.isEnabled = true
                            updateStatusText.text = getString(
                                R.string.updates_missing_asset,
                                result.versionName,
                                result.assetName,
                            )
                        }
                        null
                    }
                    UpdateCheckResult.NoRelease -> {
                        ui.post {
                            if (isFinishing || isDestroyed) return@post
                            updateButton.isEnabled = true
                            updateStatusText.text = getString(R.string.updates_no_release)
                        }
                        null
                    }
                }

                if (updateToInstall == null) return@execute

                ui.post {
                    if (isFinishing || isDestroyed) return@post
                    availableUpdate = updateToInstall
                    updateStatusText.text = getString(R.string.updates_available, updateToInstall.versionName)
                }

                val apk = GitHubAppUpdater.download(updateToInstall, cacheDir, accessToken) { progress ->
                    ui.post {
                        if (!isFinishing && !isDestroyed) {
                            updateStatusText.text = getString(R.string.updates_downloading, updateToInstall.versionName, progress)
                        }
                    }
                }

                ui.post {
                    if (isFinishing || isDestroyed) return@post
                    downloadedUpdate = apk
                    updateButton.isEnabled = true
                    installDownloadedUpdate(apk)
                }
            } catch (error: Exception) {
                ui.post {
                    if (isFinishing || isDestroyed) return@post
                    updateButton.isEnabled = true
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
            updateButton.isEnabled = true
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

        launchPackageInstaller(apk)
    }

    private fun launchPackageInstaller(apk: File) {
        updateStatusText.text = getString(R.string.updates_installing)
        updateButton.isEnabled = true
        try {
            val contentUri = FileProvider.getUriForFile(
                this,
                "${BuildConfig.APPLICATION_ID}.fileprovider",
                apk,
            )
            val viewIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            try {
                startActivity(viewIntent)
                return
            } catch (_: Exception) {
                // Fall back to ACTION_INSTALL_PACKAGE on older Fire OS builds
            }
            @Suppress("DEPRECATION")
            val installIntent = Intent(Intent.ACTION_INSTALL_PACKAGE).apply {
                data = contentUri
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true)
                putExtra(Intent.EXTRA_RETURN_RESULT, false)
            }
            startActivity(installIntent)
        } catch (error: Exception) {
            updateStatusText.text = getString(
                R.string.updates_error,
                error.message ?: "Could not open Android package installer.",
            )
        }
    }

    override fun onResume() {
        super.onResume()
        if (!waitingForInstallPermission) return
        waitingForInstallPermission = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && packageManager.canRequestPackageInstalls()) {
            downloadedUpdate?.let { launchPackageInstaller(it) }
        } else {
            updateStatusText.text = getString(R.string.updates_permission_missing)
            updateButton.isEnabled = true
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        bg.shutdownNow()
    }
}
