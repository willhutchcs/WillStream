package com.willstream.tv

import android.content.Context

class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("willstream_tv_prefs", Context.MODE_PRIVATE)
    private val securePrefs = SecurePrefs(context)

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

    var configured: Boolean
        get() = sp.getBoolean(KEY_CONFIGURED, false)
        set(value) = sp.edit().putBoolean(KEY_CONFIGURED, value).apply()

    companion object {
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_TOKEN = "token"
        private const val KEY_GITHUB_UPDATE_TOKEN = "github_update_token"
        private const val KEY_WILLBLOCK = "willblock_enabled"
        private const val KEY_WILLBLOCK_MUSIC = "willblock_music_enabled"
        private const val KEY_AUTO_FALLBACK = "auto_fallback_enabled"
        private const val KEY_CONFIGURED = "configured"
    }
}
