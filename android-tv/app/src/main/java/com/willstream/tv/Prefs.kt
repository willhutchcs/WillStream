package com.willstream.tv

import android.content.Context

class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("willstream_tv_prefs", Context.MODE_PRIVATE)
    private val securePrefs = SecurePrefs(context)

    var standaloneMode: Boolean
        get() = sp.getBoolean(KEY_STANDALONE_MODE, true)
        set(value) = sp.edit().putBoolean(KEY_STANDALONE_MODE, value).apply()

    init {
        if (!sp.getBoolean(KEY_AUTO_CATALOG_DEFAULT_OFF_MIGRATED, false)) {
            sp.edit()
                .putBoolean(KEY_AUTO_CATALOG, false)
                .putBoolean(KEY_AUTO_CATALOG_DEFAULT_OFF_MIGRATED, true)
                .apply()
        }
    }

    var autoCatalogEnabled: Boolean
        get() = sp.getBoolean(KEY_AUTO_CATALOG, false)
        set(value) = sp.edit()
            .putBoolean(KEY_AUTO_CATALOG, value)
            .putBoolean(KEY_AUTO_CATALOG_DEFAULT_OFF_MIGRATED, true)
            .apply()

    var customSourcesText: String
        get() = sp.getString(KEY_CUSTOM_SOURCES, LocalSourceStore.DEFAULT_SOURCES_TEXT)!!
        set(value) = sp.edit().putString(KEY_CUSTOM_SOURCES, value).apply()

    var loadingSpinnersEnabled: Boolean
        get() = sp.getBoolean(KEY_LOADING_SPINNERS, true)
        set(value) = sp.edit().putBoolean(KEY_LOADING_SPINNERS, value).apply()

    var cloudflareDohEnabled: Boolean
        get() = sp.getBoolean(KEY_CLOUDFLARE_DOH, true)
        set(value) = sp.edit().putBoolean(KEY_CLOUDFLARE_DOH, value).apply()

    var serverUrl: String
        get() = sp.getString(KEY_SERVER_URL, "http://192.168.0.98:17846")!!.trim().trimEnd('/')
        set(value) = sp.edit().putString(KEY_SERVER_URL, value.trim().trimEnd('/')).apply()

    var token: String
        get() = sp.getString(KEY_TOKEN, "")!!.trim()
        set(value) = sp.edit().putString(KEY_TOKEN, value.trim()).apply()

    var githubUpdateToken: String
        get() = securePrefs.get(KEY_GITHUB_UPDATE_TOKEN)
        set(value) = securePrefs.put(KEY_GITHUB_UPDATE_TOKEN, value.trim())

    var willblockEnabled: Boolean
        get() = sp.getBoolean(KEY_WILLBLOCK, true)
        set(value) = sp.edit().putBoolean(KEY_WILLBLOCK, value).apply()

    var willblockMusicEnabled: Boolean
        get() = sp.getBoolean(KEY_WILLBLOCK_MUSIC, true)
        set(value) = sp.edit().putBoolean(KEY_WILLBLOCK_MUSIC, value).apply()

    var autoFallbackEnabled: Boolean
        get() = sp.getBoolean(KEY_AUTO_FALLBACK, true)
        set(value) = sp.edit().putBoolean(KEY_AUTO_FALLBACK, value).apply()

    var lastStreamDiagnostic: String
        get() = sp.getString(KEY_LAST_STREAM_DIAGNOSTIC, "")!!.take(48_000)
        set(value) = sp.edit().putString(KEY_LAST_STREAM_DIAGNOSTIC, value.take(48_000)).apply()

    var configured: Boolean
        get() = sp.getBoolean(KEY_CONFIGURED, true)
        set(value) = sp.edit().putBoolean(KEY_CONFIGURED, value).apply()

    companion object {
        private const val KEY_STANDALONE_MODE = "standalone_mode"
        private const val KEY_AUTO_CATALOG = "auto_catalog_enabled"
        private const val KEY_AUTO_CATALOG_DEFAULT_OFF_MIGRATED = "auto_catalog_default_off_migrated"
        private const val KEY_CUSTOM_SOURCES = "custom_sources_text"
        private const val KEY_LOADING_SPINNERS = "loading_spinners_enabled"
        private const val KEY_CLOUDFLARE_DOH = "cloudflare_doh_enabled"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_TOKEN = "token"
        private const val KEY_GITHUB_UPDATE_TOKEN = "github_update_token"
        private const val KEY_WILLBLOCK = "willblock_enabled"
        private const val KEY_WILLBLOCK_MUSIC = "willblock_music_enabled"
        private const val KEY_AUTO_FALLBACK = "auto_fallback_enabled"
        private const val KEY_LAST_STREAM_DIAGNOSTIC = "last_stream_diagnostic"
        private const val KEY_CONFIGURED = "configured"
    }
}
