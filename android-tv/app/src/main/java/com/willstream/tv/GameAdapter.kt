package com.willstream.tv

import android.graphics.Color
import android.view.KeyEvent
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.animation.DecelerateInterpolator
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.recyclerview.widget.RecyclerView

class GameAdapter(
    private val onWatchGame: (GameInfo) -> Unit,
    private val onToggleQueue: (GameInfo) -> Unit,
    private val onGameFocused: (GameInfo) -> Unit = {}
) : RecyclerView.Adapter<GameAdapter.GameVH>() {

    private var games: List<GameInfo> = emptyList()
    private var queuedIds: Set<String> = emptySet()

    fun submit(newGames: List<GameInfo>, newQueuedIds: Set<String>) {
        val nextQueued = newQueuedIds.toSet()
        if (games == newGames && queuedIds == nextQueued) return
        val oldGames = games
        val oldQueued = queuedIds
        val sameIds = oldGames.size == newGames.size && oldGames.indices.all { oldGames[it].gameId == newGames[it].gameId }
        games = newGames
        queuedIds = nextQueued
        if (sameIds && games.isNotEmpty()) {
            for (i in games.indices) {
                val id = games[i].gameId
                if (oldGames[i] != games[i]) {
                    notifyItemChanged(i)
                } else if (oldQueued.contains(id) != nextQueued.contains(id)) {
                    notifyItemChanged(i, PAYLOAD_QUEUE)
                }
            }
        } else {
            notifyDataSetChanged()
        }
    }

    fun updateQueue(newQueuedIds: Set<String>) {
        val previous = queuedIds
        queuedIds = newQueuedIds.toSet()
        for (index in games.indices) {
            val id = games[index].gameId
            if (previous.contains(id) != queuedIds.contains(id)) {
                notifyItemChanged(index, PAYLOAD_QUEUE)
            }
        }
    }

    fun positionOf(gameId: String): Int = games.indexOfFirst { it.gameId == gameId }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): GameVH {
        val view = LayoutInflater.from(parent.context).inflate(R.layout.item_game_card, parent, false)
        return GameVH(view)
    }

    override fun onBindViewHolder(holder: GameVH, position: Int) {
        val game = games[position]
        holder.bind(game, queuedIds.contains(game.gameId))
    }

    override fun onBindViewHolder(holder: GameVH, position: Int, payloads: MutableList<Any>) {
        if (payloads.isNotEmpty() && payloads.contains(PAYLOAD_QUEUE)) {
            holder.bindQueue(queuedIds.contains(games[position].gameId))
        } else {
            super.onBindViewHolder(holder, position, payloads)
        }
    }

    override fun getItemCount(): Int = games.size

    companion object {
        private const val PAYLOAD_QUEUE = "queue"
    }

    inner class GameVH(itemView: View) : RecyclerView.ViewHolder(itemView) {
        private val density = itemView.resources.displayMetrics.density
        private val statusBadge: TextView = itemView.findViewById(R.id.statusBadge)
        private val queuedBadge: TextView = itemView.findViewById(R.id.queuedBadge)
        private val clutchPill: TextView = itemView.findViewById(R.id.clutchPill)
        private val awayLogo: ImageView = itemView.findViewById(R.id.awayLogo)
        private val awayLogoFallback: TextView = itemView.findViewById(R.id.awayLogoFallback)
        private val awayCode: TextView = itemView.findViewById(R.id.awayCode)
        private val awayName: TextView = itemView.findViewById(R.id.awayName)
        private val awayRecord: TextView = itemView.findViewById(R.id.awayRecord)
        private val awayScore: TextView = itemView.findViewById(R.id.awayScore)
        private val homeRow: LinearLayout = itemView.findViewById(R.id.homeRow)
        private val homeLogo: ImageView = itemView.findViewById(R.id.homeLogo)
        private val homeLogoFallback: TextView = itemView.findViewById(R.id.homeLogoFallback)
        private val homeCode: TextView = itemView.findViewById(R.id.homeCode)
        private val homeName: TextView = itemView.findViewById(R.id.homeName)
        private val homeRecord: TextView = itemView.findViewById(R.id.homeRecord)
        private val homeScore: TextView = itemView.findViewById(R.id.homeScore)
        private var boundGame: GameInfo? = null

        init {
            itemView.setOnClickListener { boundGame?.let(onWatchGame) }
            itemView.setOnLongClickListener {
                boundGame?.let(onToggleQueue)
                true
            }
            itemView.setOnKeyListener { _, keyCode, event ->
                if (event.action == KeyEvent.ACTION_DOWN &&
                    (keyCode == KeyEvent.KEYCODE_M || keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE)
                ) {
                    boundGame?.let(onToggleQueue)
                    true
                } else {
                    false
                }
            }
            itemView.onFocusChangeListener = View.OnFocusChangeListener { _, hasFocus ->
                itemView.animate().cancel()
                itemView.animate()
                    .scaleX(if (hasFocus) 1.045f else 1f)
                    .scaleY(if (hasFocus) 1.045f else 1f)
                    .setDuration(170L)
                    .setInterpolator(DecelerateInterpolator())
                    .start()
                itemView.elevation = if (hasFocus) 16f * density else 2f * density
                if (hasFocus) boundGame?.let(onGameFocused)
            }
        }

        fun bind(game: GameInfo, isQueued: Boolean) {
            boundGame = game
            val focused = itemView.isFocused
            itemView.scaleX = if (focused) 1.045f else 1f
            itemView.scaleY = if (focused) 1.045f else 1f
            itemView.elevation = if (focused) 16f * density else 2f * density
            applyQueueVisual(isQueued)

            val badgeText = displayStatusLabel(game)
            statusBadge.text = badgeText.uppercase()
            when (game.status) {
                "live" -> {
                    statusBadge.setBackgroundResource(R.drawable.badge_live)
                    statusBadge.setTextColor(Color.parseColor("#FF6961"))
                }
                "final" -> {
                    statusBadge.setBackgroundResource(R.drawable.badge_final)
                    statusBadge.setTextColor(Color.parseColor("#A1A1A6"))
                }
                else -> {
                    statusBadge.setBackgroundResource(R.drawable.badge_upcoming)
                    statusBadge.setTextColor(Color.parseColor("#64A8FF"))
                }
            }
            clutchPill.visibility = if (game.isClutch()) View.VISIBLE else View.GONE

            if (game.eventOnly) {
                homeRow.visibility = View.GONE
                awayCode.text = game.league.uppercase().take(5)
                awayName.text = game.eventName.ifBlank { game.league.replace('-', ' ').uppercase() }
                awayRecord.text = game.seriesText.ifBlank { displayStatusLabel(game) }
                awayScore.text = ""
                TeamLogoLoader.load(
                    awayLogo,
                    awayLogoFallback,
                    "",
                    TeamLogoLoader.monogramFor(game.eventName.ifBlank { game.league })
                )
            } else {
                homeRow.visibility = View.VISIBLE
                bindTeam(
                    game.awayTeam,
                    awayLogo,
                    awayLogoFallback,
                    awayCode,
                    awayName,
                    awayRecord,
                    awayScore,
                    showScore = game.status != "upcoming"
                )
                bindTeam(
                    game.homeTeam,
                    homeLogo,
                    homeLogoFallback,
                    homeCode,
                    homeName,
                    homeRecord,
                    homeScore,
                    showScore = game.status != "upcoming"
                )
            }
        }

        fun bindQueue(isQueued: Boolean) {
            applyQueueVisual(isQueued)
        }

        private fun applyQueueVisual(isQueued: Boolean) {
            itemView.isSelected = isQueued
            queuedBadge.visibility = if (isQueued) View.VISIBLE else View.GONE
        }

        private fun bindTeam(
            team: TeamInfo,
            logo: ImageView,
            fallback: TextView,
            code: TextView,
            name: TextView,
            record: TextView,
            score: TextView,
            showScore: Boolean
        ) {
            code.text = TeamLogoLoader.teamCode(team)
            name.text = team.displayName()
            record.text = team.record
            score.text = if (showScore) team.score.toString() else "\u2013"
            TeamLogoLoader.load(logo, fallback, team.logoUrl, TeamLogoLoader.teamMonogram(team))
        }
    }
}
