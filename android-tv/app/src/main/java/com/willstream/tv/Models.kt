package com.willstream.tv

import org.json.JSONArray
import org.json.JSONObject
import java.io.Serializable
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

fun displayStatusLabel(game: GameInfo): String {
    if (game.status == "upcoming") {
        val raw = game.startTimeUTC.trim()
        val clean = raw.removeSuffix("Z").substringBefore('.').trim()
        if (clean.length >= 16 && clean.contains('T')) {
            try {
                val pattern = if (clean.length >= 19) "yyyy-MM-dd'T'HH:mm:ss" else "yyyy-MM-dd'T'HH:mm"
                val parser = SimpleDateFormat(pattern, Locale.US).apply {
                    timeZone = TimeZone.getTimeZone("UTC")
                }
                val date = parser.parse(if (clean.length >= 19) clean.take(19) else clean.take(16))
                if (date != null) {
                    val now = Calendar.getInstance()
                    val tipoff = Calendar.getInstance().apply { time = date }
                    val sameDay = now.get(Calendar.YEAR) == tipoff.get(Calendar.YEAR) &&
                        now.get(Calendar.DAY_OF_YEAR) == tipoff.get(Calendar.DAY_OF_YEAR)
                    val formatter = SimpleDateFormat(if (sameDay) "h:mm a" else "EEE h:mm a", Locale.getDefault())
                    return formatter.format(date)
                }
            } catch (_: Exception) {
                // Fall through to the server label.
            }
        }
    }
    return game.statusLabel.ifBlank {
        when (game.status) {
            "live" -> "Live"
            "final" -> "Final"
            else -> "Scheduled"
        }
    }
}

data class TeamInfo(
    val id: String,
    val tricode: String,
    val city: String,
    val name: String,
    val logoUrl: String,
    val record: String,
    val score: Int,
    val isWinner: Boolean
) : Serializable {
    fun displayName(): String {
        val c = city.trim()
        val n = name.trim()
        return when {
            c.isNotEmpty() && n.isNotEmpty() -> if (n.startsWith(c, ignoreCase = true)) n else "$c $n"
            n.isNotEmpty() -> n
            c.isNotEmpty() -> c
            else -> TeamLogoLoader.teamCode(this)
        }
    }

    fun shortName(): String = name.trim().ifEmpty { city.trim() }.ifEmpty { TeamLogoLoader.teamCode(this) }

    companion object {
        fun fromJson(obj: JSONObject?): TeamInfo {
            if (obj == null) return TeamInfo("", "TBD", "", "", "", "", 0, false)
            return TeamInfo(
                id = obj.optString("id", ""),
                tricode = obj.optString("tricode", "TBD"),
                city = obj.optString("city", ""),
                name = obj.optString("name", ""),
                logoUrl = obj.optString("logoUrl", ""),
                record = obj.optString("record", ""),
                score = obj.optInt("score", 0),
                isWinner = obj.optBoolean("isWinner", false)
            )
        }
    }
}

data class GameInfo(
    val gameId: String,
    val league: String,
    val status: String, // "live", "upcoming", "final"
    val statusLabel: String,
    val quarter: String,
    val clock: String,
    val period: Int,
    val awayTeam: TeamInfo,
    val homeTeam: TeamInfo,
    val eventName: String = "",
    val eventOnly: Boolean = false,
    val finderKeywords: String = "",
    val startTimeUTC: String = "",
    val arena: String = "",
    val seriesText: String = ""
) : Serializable {
    fun searchKeywords(): String {
        if (finderKeywords.isNotBlank()) return finderKeywords
        return listOf(awayTeam.name, awayTeam.city, awayTeam.tricode, homeTeam.name, homeTeam.city, homeTeam.tricode)
            .filter { it.isNotBlank() }
            .joinToString(", ")
    }

    fun shortMatchup(): String = if (eventOnly && eventName.isNotBlank()) eventName else "${TeamLogoLoader.teamCode(awayTeam)} vs ${TeamLogoLoader.teamCode(homeTeam)}"

    fun isClutch(): Boolean {
        if (league != "nba" && league != "nfl") return false
        if (status != "live" || period < 4) return false
        val diff = kotlin.math.abs(awayTeam.score - homeTeam.score)
        return if (league == "nfl") diff <= 7 else diff <= 10 && (period > 4 || parseClockSeconds() <= 420)
    }

    private fun parseClockSeconds(): Int {
        val raw = clock.trim()
        if (raw.isEmpty()) return 999
        val parts = raw.split(":")
        return try {
            if (parts.size == 2) {
                parts[0].toInt() * 60 + parts[1].toFloat().toInt()
            } else {
                raw.toFloat().toInt()
            }
        } catch (_: Exception) {
            999
        }
    }

    companion object {
        fun fromJson(obj: JSONObject, league: String): GameInfo {
            return GameInfo(
                gameId = obj.optString("gameId", ""),
                league = obj.optString("league", league).ifBlank { league },
                status = obj.optString("status", "upcoming"),
                statusLabel = obj.optString("statusLabel", "Scheduled"),
                quarter = obj.optString("quarter", ""),
                clock = obj.optString("clock", ""),
                period = obj.optInt("period", 0),
                awayTeam = TeamInfo.fromJson(obj.optJSONObject("awayTeam")),
                homeTeam = TeamInfo.fromJson(obj.optJSONObject("homeTeam")),
                eventName = obj.optString("eventName", ""),
                eventOnly = obj.optBoolean("eventOnly", false),
                finderKeywords = obj.optString("searchKeywords", ""),
                startTimeUTC = obj.optString("startTimeUTC", ""),
                arena = obj.optString("arena", ""),
                seriesText = obj.optString("seriesText", "")
            )
        }
    }
}

data class StreamCandidate(
    val title: String,
    val websiteHost: String,
    val bitrateBps: Long,
    val bitrateLabel: String,
    val width: Int,
    val height: Int,
    val kind: String,
    val isNba: Boolean,
    val proxySessionId: String,
    val proxyUrl: String,
    val manifestUrl: String,
    val referer: String,
    val origin: String,
    val sourceUrl: String = "",
    val listingSourceUrl: String = "",
    val stability: Int = -1,
    val userAgent: String = ""
) : Serializable {
    fun qualityLabel(): String {
        val res = if (width > 0 && height > 0) "${width}x${height}" else ""
        val stabilityText = if (stability >= 0) "Stability $stability/100" else ""
        return listOf(res, bitrateLabel, stabilityText).filter { it.isNotBlank() && it != "Unknown" }.joinToString(" \u2022 ")
    }

    companion object {
        fun fromJson(obj: JSONObject): StreamCandidate {
            return StreamCandidate(
                title = obj.optString("title", "Stream"),
                websiteHost = obj.optString("websiteHost", ""),
                bitrateBps = obj.optLong("bitrateBps", 0L),
                bitrateLabel = obj.optString("bitrateLabel", "Unknown"),
                width = obj.optInt("width", 0),
                height = obj.optInt("height", 0),
                kind = obj.optString("kind", "hls"),
                isNba = obj.optBoolean("isNba", false),
                proxySessionId = obj.optString("proxySessionId", ""),
                proxyUrl = obj.optString("proxyUrl", ""),
                manifestUrl = obj.optString("manifestUrl", ""),
                referer = obj.optString("referer", ""),
                origin = obj.optString("origin", ""),
                sourceUrl = obj.optString("sourceUrl", ""),
                listingSourceUrl = obj.optString("listingSourceUrl", ""),
                stability = obj.optInt("stability", -1)
            )
        }

        fun listFromJson(arr: JSONArray?): ArrayList<StreamCandidate> {
            val out = ArrayList<StreamCandidate>()
            if (arr == null) return out
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                if (obj.optString("proxyUrl").isNotBlank() || obj.optString("manifestUrl").isNotBlank()) {
                    out.add(fromJson(obj))
                }
            }
            return out
        }
    }
}

data class StreamSlotPayload(
    val gameId: String,
    val league: String,
    val title: String,
    val keywords: String,
    val isNba: Boolean,
    val candidates: ArrayList<StreamCandidate>
) : Serializable

data class ServerHealth(
    val ok: Boolean,
    val mode: String,
    val hasWillblock: Boolean,
    val hasBrowserExtractor: Boolean,
    val sourcesCount: Int,
    val latencyMs: Long,
    val error: String = "",
    val loadingSpinnerPicturesEnabled: Boolean = true
)

data class WillblockPrediction(
    val ok: Boolean,
    val isAd: Boolean,
    val label: String,
    val adConfidence: Double,
    val gameConfidence: Double,
    val error: String = ""
)

data class ClutchAlert(
    val league: String,
    val phase: String,
    val game: GameInfo
)
