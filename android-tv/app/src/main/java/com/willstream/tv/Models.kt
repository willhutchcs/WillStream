package com.willstream.tv

import org.json.JSONArray
import org.json.JSONObject
import java.io.Serializable

data class TeamInfo(
    val id: String,
    val tricode: String,
    val city: String,
    val name: String,
    val record: String,
    val score: Int,
    val isWinner: Boolean
) : Serializable {
    fun displayName(): String = listOf(city, name).filter { it.isNotBlank() }.joinToString(" ").ifBlank { tricode }

    companion object {
        fun fromJson(obj: JSONObject?): TeamInfo {
            if (obj == null) return TeamInfo("", "TBD", "", "", "", 0, false)
            return TeamInfo(
                id = obj.optString("id", ""),
                tricode = obj.optString("tricode", "TBD"),
                city = obj.optString("city", ""),
                name = obj.optString("name", ""),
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
    val homeTeam: TeamInfo
) : Serializable {
    fun searchKeywords(): String {
        return listOf(awayTeam.name, awayTeam.city, awayTeam.tricode, homeTeam.name, homeTeam.city, homeTeam.tricode)
            .filter { it.isNotBlank() }
            .joinToString(", ")
    }

    fun shortMatchup(): String = "${awayTeam.tricode} vs ${homeTeam.tricode}"

    fun isClutch(): Boolean {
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
                homeTeam = TeamInfo.fromJson(obj.optJSONObject("homeTeam"))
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
    val origin: String
) : Serializable {
    fun qualityLabel(): String {
        val res = if (width > 0 && height > 0) "${width}x${height}" else ""
        return listOf(res, bitrateLabel).filter { it.isNotBlank() && it != "Unknown" }.joinToString(" • ")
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
                origin = obj.optString("origin", "")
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
    val error: String = ""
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
