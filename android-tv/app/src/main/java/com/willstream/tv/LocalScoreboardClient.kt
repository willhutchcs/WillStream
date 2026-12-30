package com.willstream.tv

import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt

class LocalScoreboardClient(private val http: OkHttpClient) {

    private data class CacheEntry<T>(val data: T, val expiresAt: Long)
    private data class TeamStanding(val rank: Int, val label: String, val division: String)

    private val scoreboardCache = ConcurrentHashMap<String, CacheEntry<List<GameInfo>>>()
    private val standingsCache = ConcurrentHashMap<String, CacheEntry<Map<String, TeamStanding>>>()
    @Volatile
    private var scheduleCache: CacheEntry<Map<String, JSONArray>>? = null

    private val etZone = TimeZone.getTimeZone("America/New_York")
    private val utcZone = TimeZone.getTimeZone("UTC")
    private val pool = Executors.newCachedThreadPool()

    fun fetchScoreboard(league: String, forceRefresh: Boolean = false): Pair<List<GameInfo>, String?> {
        return try {
            val normalized = league.trim().lowercase().ifBlank { "nba" }
            val games = when (normalized) {
                "nfl" -> getNflScoreboard(forceRefresh)
                "nba" -> getNbaScoreboard(forceRefresh)
                else -> getAdditionalScoreboard(normalized, forceRefresh)
            }
            Pair(games, null)
        } catch (e: Exception) {
            Pair(emptyList(), e.message ?: "Failed to load scoreboard")
        }
    }

    fun checkClutchGames(): List<ClutchAlert> {
        val alerts = ArrayList<ClutchAlert>()
        for (league in listOf("nba", "nfl")) {
            val (games, _) = fetchScoreboard(league, forceRefresh = false)
            for (g in games) {
                if (g.isClutch()) {
                    val phase = if (g.period > 4) "ot" else "q4"
                    alerts.add(ClutchAlert(league = league, phase = phase, game = g))
                }
            }
        }
        alerts.sortWith(compareByDescending<ClutchAlert> { it.phase == "ot" }
            .thenBy { kotlin.math.abs(it.game.awayTeam.score - it.game.homeTeam.score) })
        return alerts
    }

    private fun todayEasternDate(): String {
        val fmt = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = etZone }
        return fmt.format(Calendar.getInstance(etZone).time)
    }

    private fun easternDateForIso(rawIso: String): String? {
        val trimmed = rawIso.trim()
        if (trimmed.length < 16) return null
        val clean = trimmed.removeSuffix("Z").substringBefore('.').trim()
        val pattern = if (clean.length >= 19) "yyyy-MM-dd'T'HH:mm:ss" else "yyyy-MM-dd'T'HH:mm"
        return try {
            val parser = SimpleDateFormat(pattern, Locale.US).apply { timeZone = utcZone }
            val date = parser.parse(if (clean.length >= 19) clean.take(19) else clean.take(16)) ?: return null
            val outFmt = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = etZone }
            outFmt.format(date)
        } catch (_: Exception) {
            null
        }
    }

    private fun fetchJson(url: String, headers: Map<String, String> = emptyMap(), timeoutMs: Long = 8000L): JSONObject {
        val client = http.newBuilder().callTimeout(timeoutMs, TimeUnit.MILLISECONDS).build()
        val req = Request.Builder().url(url).get()
        for ((k, v) in headers) req.header(k, v)
        client.newCall(req.build()).execute().use { res ->
            if (!res.isSuccessful) throw RuntimeException("HTTP ${res.code} from $url")
            val text = res.body?.string().orEmpty()
            return JSONObject(text)
        }
    }

    private fun getNbaScoreboard(forceRefresh: Boolean): List<GameInfo> {
        val targetDate = todayEasternDate()
        val cacheKey = "nba:$targetDate"
        val now = System.currentTimeMillis()
        scoreboardCache[cacheKey]?.let { if (!forceRefresh && it.expiresAt > now) return it.data }

        val rankFuture: Future<Map<String, TeamStanding>> = pool.submit<Map<String, TeamStanding>> { getStandings("nba") }
        var games: List<GameInfo>? = null

        try {
            val data = fetchJson(NBA_TODAY_URL, NBA_HEADERS)
            val sb = data.optJSONObject("scoreboard")
            if (sb != null && sb.optString("gameDate") == targetDate) {
                val arr = sb.optJSONArray("games") ?: JSONArray()
                val parsed = ArrayList<GameInfo>(arr.length())
                for (i in 0 until arr.length()) {
                    arr.optJSONObject(i)?.let { parsed.add(normalizeNbaGame(it)) }
                }
                games = sortGames(parsed)
            }
        } catch (_: Exception) {
        }

        if (games == null) {
            try {
                val compact = targetDate.replace("-", "")
                val data = fetchJson("$ESPN_NBA_SCOREBOARD_URL?dates=$compact")
                val events = filterEventsByEasternDate(data.optJSONArray("events"), targetDate)
                games = sortGames(events.map { normalizeEspnEvent(it, "nba") })
            } catch (_: Exception) {
            }
        }

        if (games == null) {
            val scheduleMap = getNbaScheduleMap()
            val arr = scheduleMap[targetDate] ?: JSONArray()
            val parsed = ArrayList<GameInfo>(arr.length())
            for (i in 0 until arr.length()) {
                arr.optJSONObject(i)?.let { parsed.add(normalizeScheduleGame(it)) }
            }
            games = sortGames(parsed)
        }

        val ranks = try { rankFuture.get() } catch (_: Exception) { emptyMap() }
        val enriched = attachRanks(games, ranks)
        scoreboardCache[cacheKey] = CacheEntry(enriched, now + LIVE_CACHE_TTL_MS)
        return enriched
    }

    private fun getNflScoreboard(forceRefresh: Boolean): List<GameInfo> {
        val targetDate = todayEasternDate()
        val cacheKey = "nfl:$targetDate"
        val now = System.currentTimeMillis()
        scoreboardCache[cacheKey]?.let { if (!forceRefresh && it.expiresAt > now) return it.data }

        val compact = targetDate.replace("-", "")
        val rankFuture: Future<Map<String, TeamStanding>> = pool.submit<Map<String, TeamStanding>> { getStandings("nfl") }
        val data = fetchJson("$ESPN_NFL_SCOREBOARD_URL?dates=$compact")
        val events = filterEventsByEasternDate(data.optJSONArray("events"), targetDate)
        val sorted = sortGames(events.map { normalizeEspnEvent(it, "nfl") })
        val ranks = try { rankFuture.get() } catch (_: Exception) { emptyMap() }
        val enriched = attachRanks(sorted, ranks)
        val hasLive = enriched.any { it.status == "live" }
        scoreboardCache[cacheKey] = CacheEntry(enriched, now + if (hasLive) LIVE_CACHE_TTL_MS else DATE_CACHE_TTL_MS)
        return enriched
    }

    private fun getAdditionalScoreboard(league: String, forceRefresh: Boolean): List<GameInfo> {
        val date = todayEasternDate()
        val cacheKey = "$league:$date"
        val now = System.currentTimeMillis()
        scoreboardCache[cacheKey]?.let { if (!forceRefresh && it.expiresAt > now) return it.data }

        val rawGames = ArrayList<GameInfo>()
        if (league == "home" || league == "big-events") {
            val futures = HOME_LEAGUES.map { sport ->
                pool.submit<List<GameInfo>> {
                    try {
                        fetchScoreboard(sport, forceRefresh).first
                    } catch (_: Exception) {
                        emptyList()
                    }
                }
            }
            for (f in futures) {
                try {
                    rawGames.addAll(f.get())
                } catch (_: Exception) {
                }
            }
            if (league == "big-events") {
                val filtered = rawGames.filter { g ->
                    g.status != "final" && Regex("""world cup|super bowl|stanley cup final|world series|nba finals|championship|\bfinals?\b|major|masters tournament|us open|wimbledon|ufc\s+\d+""", RegexOption.IGNORE_CASE)
                        .containsMatchIn("${g.seriesText} ${g.eventName}")
                }
                rawGames.clear()
                rawGames.addAll(filtered)
            }
        } else {
            val feeds = SPORT_FEEDS[league] ?: throw IllegalArgumentException("Unknown sport: $league")
            val compact = date.replace("-", "")
            val dateQuery = if (league in RANGE_SPORTS) {
                val cal = Calendar.getInstance(utcZone).apply { add(Calendar.DAY_OF_YEAR, 30) }
                val endFmt = SimpleDateFormat("yyyyMMdd", Locale.US).apply { timeZone = utcZone }
                "$compact-${endFmt.format(cal.time)}"
            } else {
                compact
            }
            val ncaaLimit = if (league == "ncaam" || league == "ncaaw" || league == "ncaaf") "&limit=500" else ""
            val futures = feeds.map { feed ->
                pool.submit<List<GameInfo>> {
                    val data = fetchJson("https://site.api.espn.com/apis/site/v2/sports/$feed/scoreboard?dates=$dateQuery$ncaaLimit")
                    val events = data.optJSONArray("events") ?: JSONArray()
                    val out = ArrayList<GameInfo>(events.length())
                    for (i in 0 until events.length()) {
                        events.optJSONObject(i)?.let { out.add(normalizeAdditionalEvent(it, league, feed)) }
                    }
                    out
                }
            }
            var anySuccess = false
            var lastErr: Exception? = null
            for (f in futures) {
                try {
                    rawGames.addAll(f.get())
                    anySuccess = true
                } catch (e: Exception) {
                    lastErr = e
                }
            }
            if (!anySuccess && lastErr != null) throw lastErr
        }

        val unique = LinkedHashMap<String, GameInfo>()
        for (g in rawGames) unique[g.gameId] = g
        val sorted = sortGames(unique.values.toList())
        val hasLive = sorted.any { it.status == "live" }
        scoreboardCache[cacheKey] = CacheEntry(sorted, now + if (hasLive) LIVE_CACHE_TTL_MS else DATE_CACHE_TTL_MS)
        return sorted
    }

    private fun getNbaScheduleMap(): Map<String, JSONArray> {
        val now = System.currentTimeMillis()
        scheduleCache?.let { if (it.expiresAt > now) return it.data }
        val payload = fetchJson(NBA_SCHEDULE_URL, NBA_HEADERS, 12_000L)
        val gameDates = payload.optJSONObject("leagueSchedule")?.optJSONArray("gameDates") ?: JSONArray()
        val map = HashMap<String, JSONArray>()
        val datePattern = Regex("""^(\d{2})/(\d{2})/(\d{4})""")
        for (i in 0 until gameDates.length()) {
            val entry = gameDates.optJSONObject(i) ?: continue
            val m = datePattern.find(entry.optString("gameDate")) ?: continue
            val iso = "${m.groupValues[3]}-${m.groupValues[1]}-${m.groupValues[2]}"
            map[iso] = entry.optJSONArray("games") ?: JSONArray()
        }
        scheduleCache = CacheEntry(map, now + SCHEDULE_CACHE_TTL_MS)
        return map
    }

    private fun getStandings(league: String): Map<String, TeamStanding> {
        val now = System.currentTimeMillis()
        standingsCache[league]?.let { if (it.expiresAt > now) return it.data }
        val url = if (league == "nfl") ESPN_NFL_STANDINGS_URL else ESPN_NBA_STANDINGS_URL
        return try {
            val json = fetchJson(url)
            val map = if (league == "nba") parseConferenceSeeds(json) else parseDivisionRankings(json)
            standingsCache[league] = CacheEntry(map, now + STANDINGS_CACHE_TTL_MS)
            map
        } catch (_: Exception) {
            standingsCache[league]?.data ?: emptyMap()
        }
    }

    private fun statValue(entry: JSONObject, name: String): Double? {
        val stats = entry.optJSONArray("stats") ?: return null
        for (i in 0 until stats.length()) {
            val s = stats.optJSONObject(i) ?: continue
            if (s.optString("name") == name && !s.isNull("value")) {
                return s.optDouble("value")
            }
        }
        return null
    }

    private fun parseConferenceSeeds(json: JSONObject): Map<String, TeamStanding> {
        val out = HashMap<String, TeamStanding>()
        val conferences = json.optJSONArray("children") ?: return out
        for (c in 0 until conferences.length()) {
            val conf = conferences.optJSONObject(c) ?: continue
            val confName = conf.optString("name", "")
            val rawEntries = conf.optJSONObject("standings")?.optJSONArray("entries") ?: continue
            val entries = (0 until rawEntries.length()).mapNotNull { rawEntries.optJSONObject(it) }
                .sortedWith(compareBy<JSONObject> { statValue(it, "playoffSeed") ?: 99.0 }
                    .thenByDescending { statValue(it, "winPercent") ?: 0.0 })
            entries.forEachIndexed { idx, entry ->
                val rawAbbr = entry.optJSONObject("team")?.optString("abbreviation")?.trim()?.uppercase().orEmpty()
                if (rawAbbr.isEmpty()) return@forEachIndexed
                val rawSeed = statValue(entry, "playoffSeed")
                val rank = if (rawSeed != null && rawSeed > 0) rawSeed.roundToInt() else idx + 1
                val standing = TeamStanding(rank, "#$rank", confName)
                out[rawAbbr] = standing
                ESPN_TO_NBA_TRICODE[rawAbbr]?.let { out[it] = standing }
            }
        }
        return out
    }

    private fun parseDivisionRankings(json: JSONObject): Map<String, TeamStanding> {
        val out = HashMap<String, TeamStanding>()
        val conferences = json.optJSONArray("children") ?: return out
        for (c in 0 until conferences.length()) {
            val conf = conferences.optJSONObject(c) ?: continue
            val divs = conf.optJSONArray("children") ?: continue
            for (d in 0 until divs.length()) {
                val div = divs.optJSONObject(d) ?: continue
                val divName = div.optString("name", "")
                val rawEntries = div.optJSONObject("standings")?.optJSONArray("entries") ?: continue
                val entries = (0 until rawEntries.length()).mapNotNull { rawEntries.optJSONObject(it) }
                    .sortedWith(compareBy<JSONObject> { statValue(it, "gamesBehind") ?: 0.0 }
                        .thenByDescending { statValue(it, "winPercent") ?: 0.0 }
                        .thenBy { statValue(it, "playoffSeed") ?: 99.0 })
                entries.forEachIndexed { idx, entry ->
                    val rawAbbr = entry.optJSONObject("team")?.optString("abbreviation")?.trim()?.uppercase().orEmpty()
                    if (rawAbbr.isEmpty()) return@forEachIndexed
                    val rank = idx + 1
                    out[rawAbbr] = TeamStanding(rank, "#$rank", divName)
                }
            }
        }
        return out
    }

    private fun attachRanks(games: List<GameInfo>, ranks: Map<String, TeamStanding>): List<GameInfo> {
        if (ranks.isEmpty()) return games
        return games.map { g ->
            val awayRank = ranks[g.awayTeam.tricode.uppercase()]
            val homeRank = ranks[g.homeTeam.tricode.uppercase()]
            g.copy(
                awayTeam = if (awayRank != null && g.awayTeam.record.isNotBlank()) g.awayTeam.copy(record = "${awayRank.label} ${g.awayTeam.record}") else g.awayTeam,
                homeTeam = if (homeRank != null && g.homeTeam.record.isNotBlank()) g.homeTeam.copy(record = "${homeRank.label} ${g.homeTeam.record}") else g.homeTeam
            )
        }
    }

    private fun filterEventsByEasternDate(events: JSONArray?, targetDate: String): List<JSONObject> {
        if (events == null) return emptyList()
        val out = ArrayList<JSONObject>()
        for (i in 0 until events.length()) {
            val ev = events.optJSONObject(i) ?: continue
            val rawDate = ev.optString("date").ifBlank {
                ev.optJSONArray("competitions")?.optJSONObject(0)?.optString("date").orEmpty()
            }
            if (easternDateForIso(rawDate) == targetDate) out.add(ev)
        }
        return out
    }

    private fun parseGameClock(raw: String): String {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return ""
        val match = Regex("""^PT(?:(\d+)M)?(\d+(?:\.\d+)?)S$""", RegexOption.IGNORE_CASE).matchEntire(trimmed)
            ?: return trimmed
        val mins = match.groupValues[1].toIntOrNull() ?: 0
        val secs = match.groupValues[2].toDoubleOrNull() ?: return ""
        if (mins == 0 && secs == 0.0) return "0:00"
        if (mins == 0 && secs < 60.0) return String.format(Locale.US, "%.1f", secs)
        return "$mins:${String.format(Locale.US, "%02d", secs.toInt())}"
    }

    private fun formatQuarter(period: Int): String = when {
        period <= 0 -> ""
        period <= 4 -> "Q$period"
        period - 4 == 1 -> "OT"
        else -> "${period - 4}OT"
    }

    private fun formatFinalLabel(period: Int, statusText: String): String {
        val clean = statusText.trim()
        if (clean.contains("final", ignoreCase = true) && !clean.equals("final", ignoreCase = true)) {
            return clean
        }
        return when {
            period > 5 -> "Final/${period - 4}OT"
            period == 5 -> "Final/OT"
            else -> "Final"
        }
    }

    private fun normalizeNbaTeam(team: JSONObject?, opponentScore: Int, isFinal: Boolean): TeamInfo {
        val score = team?.optInt("score", 0) ?: 0
        val wins = if (team != null && !team.isNull("wins")) team.optInt("wins") else -1
        val losses = if (team != null && !team.isNull("losses")) team.optInt("losses") else -1
        val record = if (wins >= 0 && losses >= 0) "$wins-$losses" else ""
        val teamId = team?.optString("teamId", "").orEmpty()
        val logoUrl = if (teamId.isNotBlank()) "https://cdn.nba.com/logos/nba/$teamId/primary/L/logo.svg" else ""
        return TeamInfo(
            id = teamId,
            tricode = team?.optString("teamTricode", "TBD").orEmpty().ifBlank { "TBD" },
            city = team?.optString("teamCity", "").orEmpty(),
            name = team?.optString("teamName", "").orEmpty(),
            logoUrl = logoUrl,
            record = record,
            score = score,
            isWinner = isFinal && score > opponentScore
        )
    }

    private fun normalizeNbaGame(game: JSONObject): GameInfo {
        val rawStatus = game.optInt("gameStatus", 1)
        val status = when (rawStatus) {
            2 -> "live"
            3 -> "final"
            else -> "upcoming"
        }
        val rawText = game.optString("gameStatusText", "").trim()
        val period = game.optInt("period", 0)
        var quarter = ""
        var clock = ""
        var statusLabel = rawText.ifBlank { "Scheduled" }
        if (status == "live") {
            val lower = rawText.lowercase()
            if (lower.contains("half")) {
                quarter = "Half"
                statusLabel = "Halftime"
            } else if (lower.startsWith("end of")) {
                quarter = formatQuarter(period)
                clock = "0:00"
                statusLabel = "End $quarter"
            } else {
                quarter = formatQuarter(period)
                clock = parseGameClock(game.optString("gameClock", ""))
                statusLabel = when {
                    quarter.isNotEmpty() && clock.isNotEmpty() -> "$quarter • $clock"
                    quarter.isNotEmpty() -> quarter
                    clock.isNotEmpty() -> clock
                    else -> rawText.ifBlank { "Live" }
                }
            }
        } else if (status == "final") {
            quarter = formatQuarter(period)
            statusLabel = formatFinalLabel(period, rawText)
        }

        val awayObj = game.optJSONObject("awayTeam")
        val homeObj = game.optJSONObject("homeTeam")
        val awayScore = awayObj?.optInt("score", 0) ?: 0
        val homeScore = homeObj?.optInt("score", 0) ?: 0
        val arenaName = game.optString("arenaName", "")
        val arenaCity = game.optString("arenaCity", "")
        val arena = if (arenaName.isNotBlank()) {
            if (arenaCity.isNotBlank()) "$arenaName, $arenaCity" else arenaName
        } else ""
        return GameInfo(
            gameId = game.optString("gameId", ""),
            league = "nba",
            status = status,
            statusLabel = statusLabel,
            quarter = quarter,
            clock = clock,
            period = period,
            awayTeam = normalizeNbaTeam(awayObj, homeScore, status == "final"),
            homeTeam = normalizeNbaTeam(homeObj, awayScore, status == "final"),
            startTimeUTC = game.optString("gameTimeUTC", "").ifBlank { game.optString("gameDateTimeUTC", "") },
            arena = arena,
            seriesText = game.optString("seriesText", "").ifBlank { game.optString("gameLabel", "") }.trim()
        )
    }

    private fun normalizeScheduleGame(game: JSONObject): GameInfo {
        val rawStatus = game.optInt("gameStatus", 1)
        val status = when (rawStatus) {
            2 -> "live"
            3 -> "final"
            else -> "upcoming"
        }
        val rawText = game.optString("gameStatusText", "").trim()
        val awayObj = game.optJSONObject("awayTeam")
        val homeObj = game.optJSONObject("homeTeam")
        val awayScore = awayObj?.optInt("score", 0) ?: 0
        val homeScore = homeObj?.optInt("score", 0) ?: 0
        return GameInfo(
            gameId = game.optString("gameId", ""),
            league = "nba",
            status = status,
            statusLabel = if (status == "final") formatFinalLabel(4, rawText) else rawText.ifBlank { "Scheduled" },
            quarter = "",
            clock = "",
            period = 0,
            awayTeam = normalizeNbaTeam(awayObj, homeScore, status == "final"),
            homeTeam = normalizeNbaTeam(homeObj, awayScore, status == "final"),
            startTimeUTC = game.optString("gameDateTimeUTC", ""),
            arena = game.optString("arenaName", ""),
            seriesText = game.optString("gameLabel", "").ifBlank { game.optString("seriesText", "") }.trim()
        )
    }

    private fun normalizeEspnCompetitor(comp: JSONObject?, oppScore: Int, isFinal: Boolean, league: String): TeamInfo {
        val team = comp?.optJSONObject("team")
        val score = comp?.optString("score", "0")?.toIntOrNull() ?: 0
        val record = comp?.optJSONArray("records")?.optJSONObject(0)?.optString("summary", "").orEmpty()
        val rawAbbr = team?.optString("abbreviation", "TBD")?.trim()?.uppercase().orEmpty().ifBlank { "TBD" }
        val tricode = if (league == "nba") (ESPN_TO_NBA_TRICODE[rawAbbr] ?: rawAbbr) else rawAbbr
        val name = if (league.startsWith("ncaa")) {
            team?.optString("name", "")?.ifBlank { team.optString("shortDisplayName", "") }.orEmpty()
        } else {
            team?.optString("shortDisplayName", "")?.ifBlank { team.optString("name", "") }.orEmpty()
        }
        return TeamInfo(
            id = team?.optString("id", "").orEmpty(),
            tricode = tricode,
            city = team?.optString("location", "").orEmpty(),
            name = name,
            logoUrl = team?.optString("logo", "").orEmpty(),
            record = record,
            score = score,
            isWinner = isFinal && (comp?.optBoolean("winner", false) == true || score > oppScore)
        )
    }

    private fun normalizeEspnEvent(event: JSONObject, league: String): GameInfo {
        val comp = event.optJSONArray("competitions")?.optJSONObject(0) ?: JSONObject()
        val competitors = comp.optJSONArray("competitors") ?: JSONArray()
        var home: JSONObject? = null
        var away: JSONObject? = null
        for (i in 0 until competitors.length()) {
            val c = competitors.optJSONObject(i) ?: continue
            if (c.optString("homeAway") == "home" && home == null) home = c
            else if (c.optString("homeAway") == "away" && away == null) away = c
        }
        if (home == null) home = competitors.optJSONObject(0)
        if (away == null) away = competitors.optJSONObject(1)

        val statusObj = comp.optJSONObject("status") ?: event.optJSONObject("status") ?: JSONObject()
        val statusType = statusObj.optJSONObject("type") ?: JSONObject()
        val state = statusType.optString("state", "pre")
        val status = when (state) {
            "in" -> "live"
            "post" -> "final"
            else -> "upcoming"
        }
        val period = statusObj.optInt("period", 0)
        val shortDetail = statusType.optString("shortDetail", "").ifBlank { statusType.optString("detail", "") }.trim()

        var quarter = ""
        var clock = ""
        var statusLabel = shortDetail.ifBlank { "Scheduled" }
        if (status == "live") {
            if (shortDetail.contains("half", ignoreCase = true)) {
                quarter = "Half"
                statusLabel = "Halftime"
            } else if (shortDetail.contains("end", ignoreCase = true)) {
                quarter = formatQuarter(period)
                clock = "0:00"
                statusLabel = shortDetail
            } else {
                quarter = formatQuarter(period)
                clock = statusObj.optString("displayClock", "")
                statusLabel = if (quarter.isNotEmpty() && clock.isNotEmpty()) "$quarter • $clock" else shortDetail.ifBlank { "Live" }
            }
        } else if (status == "final") {
            quarter = formatQuarter(period)
            statusLabel = formatFinalLabel(period, shortDetail)
        }

        val homeScore = home?.optString("score", "0")?.toIntOrNull() ?: 0
        val awayScore = away?.optString("score", "0")?.toIntOrNull() ?: 0
        val venue = comp.optJSONObject("venue")
        val venueName = venue?.optString("fullName", "").orEmpty()
        val venueCity = venue?.optJSONObject("address")?.optString("city", "").orEmpty()
        val arena = if (venueName.isNotBlank()) (if (venueCity.isNotBlank()) "$venueName, $venueCity" else venueName) else ""
        val note = comp.optJSONArray("notes")?.optJSONObject(0)?.optString("headline", "").orEmpty().trim()

        return GameInfo(
            gameId = event.optString("id", ""),
            league = league,
            status = status,
            statusLabel = statusLabel,
            quarter = quarter,
            clock = clock,
            period = period,
            awayTeam = normalizeEspnCompetitor(away, homeScore, status == "final", league),
            homeTeam = normalizeEspnCompetitor(home, awayScore, status == "final", league),
            startTimeUTC = event.optString("date", "").ifBlank { comp.optString("date", "") },
            arena = arena,
            seriesText = note
        )
    }

    private fun normalizeAdditionalEvent(event: JSONObject, league: String, feed: String): GameInfo {
        var g = normalizeEspnEvent(event, league)
        if (league == "ncaam") {
            val q = when {
                g.period > 2 -> if (g.period - 2 > 1) "OT${g.period - 2}" else "OT"
                g.period > 0 -> "${g.period}H"
                else -> ""
            }
            val label = if (g.status == "live" && q.isNotEmpty() && g.clock.isNotEmpty()) "$q • ${g.clock}" else g.statusLabel
            g = g.copy(quarter = q, statusLabel = label)
        }
        val title = event.optString("name", "").ifBlank { event.optString("shortName", "") }.trim()
        val singleEvent = league in RANGE_SPORTS
        val kw = if (singleEvent) title else listOf(
            g.awayTeam.city, g.awayTeam.name, g.awayTeam.tricode,
            g.homeTeam.city, g.homeTeam.name, g.homeTeam.tricode
        ).filter { it.isNotBlank() }.joinToString(", ")

        return if (singleEvent) {
            val state = event.optJSONObject("status")?.optJSONObject("type")?.optString("state", "").orEmpty()
            val st = when (state) {
                "in" -> "live"
                "post" -> "final"
                "pre" -> "upcoming"
                else -> g.status
            }
            val shortDetail = event.optJSONObject("status")?.optJSONObject("type")?.optString("shortDetail", "").orEmpty()
            g.copy(
                gameId = "$league:${g.gameId}",
                eventName = title,
                eventOnly = true,
                finderKeywords = kw,
                status = st,
                statusLabel = shortDetail.ifBlank { g.statusLabel },
                awayTeam = g.awayTeam.copy(name = title, city = "", tricode = league.uppercase(), logoUrl = ""),
                homeTeam = g.homeTeam.copy(name = "", city = "", tricode = "", logoUrl = "")
            )
        } else {
            g.copy(
                gameId = "$league:${g.gameId}",
                eventName = title,
                eventOnly = false,
                finderKeywords = kw
            )
        }
    }

    private fun sortGames(games: List<GameInfo>): List<GameInfo> {
        fun rank(status: String) = when (status) {
            "live" -> 0
            "upcoming" -> 1
            "final" -> 2
            else -> 9
        }
        return games.sortedWith(compareBy<GameInfo> { rank(it.status) }.thenBy { it.startTimeUTC })
    }

    companion object {
        private const val NBA_TODAY_URL = "https://cdn.nba.com/static/json/liveData/scoreboard/todaysScoreboard_00.json"
        private const val NBA_SCHEDULE_URL = "https://cdn.nba.com/static/json/staticData/scheduleLeagueV2_1.json"
        private const val ESPN_NBA_SCOREBOARD_URL = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard"
        private const val ESPN_NFL_SCOREBOARD_URL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard"
        private const val ESPN_NBA_STANDINGS_URL = "https://site.api.espn.com/apis/v2/sports/basketball/nba/standings?level=2"
        private const val ESPN_NFL_STANDINGS_URL = "https://site.api.espn.com/apis/v2/sports/football/nfl/standings?level=3"

        private val NBA_HEADERS = mapOf(
            "User-Agent" to "Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36",
            "Referer" to "https://www.nba.com/",
            "Origin" to "https://www.nba.com",
            "Accept" to "application/json, text/plain, */*"
        )

        private val ESPN_TO_NBA_TRICODE = mapOf(
            "NY" to "NYK", "WSH" to "WAS", "UTAH" to "UTA",
            "GS" to "GSW", "SA" to "SAS", "NO" to "NOP"
        )

        private val SPORT_FEEDS = mapOf(
            "ncaam" to listOf("basketball/mens-college-basketball"),
            "ncaaw" to listOf("basketball/womens-college-basketball"),
            "ncaaf" to listOf("football/college-football"),
            "soccer" to listOf("soccer/all", "soccer/fifa.world"),
            "golf" to listOf("golf/pga", "golf/lpga", "golf/eur"),
            "mma" to listOf("mma/ufc"),
            "nhl" to listOf("hockey/nhl"),
            "mlb" to listOf("baseball/mlb"),
            "tennis" to listOf("tennis/atp", "tennis/wta"),
            "racing" to listOf("racing/f1")
        )

        private val HOME_LEAGUES = listOf("nba", "nfl") + SPORT_FEEDS.keys
        private val RANGE_SPORTS = setOf("golf", "mma", "racing", "tennis")

        private const val LIVE_CACHE_TTL_MS = 12_000L
        private const val DATE_CACHE_TTL_MS = 60_000L
        private const val SCHEDULE_CACHE_TTL_MS = 15 * 60_000L
        private const val STANDINGS_CACHE_TTL_MS = 5 * 60_000L
    }
}
