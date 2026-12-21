package com.willstream.tv

import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Lightweight Server-Sent Events (SSE) client subscribed to `/api/tv/events`
 * for live clutch/overtime game alerts without polling overhead.
 */
class SseClient(
    private val prefs: Prefs,
    private val onClutchAlert: (ClutchAlert?) -> Unit
) {
    private val running = AtomicBoolean(false)
    private var thread: Thread? = null

    private val sseHttp = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS) // Keep open for SSE stream
        .build()

    fun start() {
        if (!running.compareAndSet(false, true)) return
        thread = Thread {
            while (running.get()) {
                try {
                    val base = prefs.serverUrl.trim().trimEnd('/')
                    if (base.isEmpty()) {
                        Thread.sleep(5000)
                        continue
                    }
                    val reqBuilder = Request.Builder()
                        .url("$base/api/tv/events")
                        .header("Accept", "text/event-stream")
                        .get()
                    if (prefs.token.isNotEmpty()) {
                        reqBuilder.header("Authorization", "Bearer ${prefs.token}")
                    }
                    sseHttp.newCall(reqBuilder.build()).execute().use { res ->
                        if (!res.isSuccessful) {
                            Thread.sleep(8000)
                            return@use
                        }
                        val stream = res.body?.byteStream() ?: return@use
                        val reader = BufferedReader(InputStreamReader(stream))
                        var eventName = ""
                        val dataBuilder = StringBuilder()

                        while (running.get()) {
                            val line = reader.readLine() ?: break
                            when {
                                line.startsWith("event:") -> eventName = line.substring(6).trim()
                                line.startsWith("data:") -> dataBuilder.append(line.substring(5).trim())
                                line.isEmpty() -> {
                                    if (eventName == "clutch" && dataBuilder.isNotEmpty()) {
                                        parseClutchEvent(dataBuilder.toString())
                                    }
                                    eventName = ""
                                    dataBuilder.setLength(0)
                                }
                            }
                        }
                    }
                } catch (_: Exception) {
                    // Reconnect after brief backoff
                }
                if (running.get()) {
                    try {
                        Thread.sleep(6000)
                    } catch (_: InterruptedException) {
                        break
                    }
                }
            }
        }.apply {
            isDaemon = true
            name = "WillStreamSSE"
            start()
        }
    }

    private fun parseClutchEvent(rawJson: String) {
        try {
            val json = JSONObject(rawJson)
            val alertObj = json.optJSONObject("alert")
            if (alertObj != null) {
                val gameObj = alertObj.optJSONObject("game") ?: return
                val league = alertObj.optString("league", "nba")
                onClutchAlert(ClutchAlert(league, alertObj.optString("phase", "reg"), GameInfo.fromJson(gameObj, league)))
                return
            }
            val alertsArr = json.optJSONArray("alerts")
            if (alertsArr != null && alertsArr.length() > 0) {
                val first = alertsArr.optJSONObject(0) ?: return
                val gameObj = first.optJSONObject("game") ?: first
                val league = first.optString("league", "nba")
                onClutchAlert(ClutchAlert(league, first.optString("phase", "reg"), GameInfo.fromJson(gameObj, league)))
            }
        } catch (_: Exception) {
            // Ignore malformed SSE event
        }
    }

    fun stop() {
        running.set(false)
        thread?.interrupt()
        thread = null
    }
}
