package com.willstream.tv

import android.graphics.Color
import android.view.KeyEvent
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.recyclerview.widget.RecyclerView

class GameAdapter(
    private val onWatchGame: (GameInfo) -> Unit,
    private val onToggleQueue: (GameInfo) -> Unit
) : RecyclerView.Adapter<GameAdapter.GameVH>() {

    private var games: List<GameInfo> = emptyList()
    private var queuedIds: Set<String> = emptySet()

    fun submit(newGames: List<GameInfo>, newQueuedIds: Set<String>) {
        games = newGames
        queuedIds = newQueuedIds
        notifyDataSetChanged()
    }

    fun updateQueue(newQueuedIds: Set<String>) {
        queuedIds = newQueuedIds
        notifyDataSetChanged()
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): GameVH {
        val view = LayoutInflater.from(parent.context).inflate(R.layout.item_game_card, parent, false)
        return GameVH(view)
    }

    override fun onBindViewHolder(holder: GameVH, position: Int) {
        val game = games[position]
        holder.bind(game, queuedIds.contains(game.gameId))
    }

    override fun getItemCount(): Int = games.size

    inner class GameVH(itemView: View) : RecyclerView.ViewHolder(itemView) {
        private val statusBadge: TextView = itemView.findViewById(R.id.statusBadge)
        private val queuedBadge: TextView = itemView.findViewById(R.id.queuedBadge)
        private val clutchPill: TextView = itemView.findViewById(R.id.clutchPill)
        private val awayCode: TextView = itemView.findViewById(R.id.awayCode)
        private val awayName: TextView = itemView.findViewById(R.id.awayName)
        private val awayRecord: TextView = itemView.findViewById(R.id.awayRecord)
        private val awayScore: TextView = itemView.findViewById(R.id.awayScore)
        private val homeCode: TextView = itemView.findViewById(R.id.homeCode)
        private val homeName: TextView = itemView.findViewById(R.id.homeName)
        private val homeRecord: TextView = itemView.findViewById(R.id.homeRecord)
        private val homeScore: TextView = itemView.findViewById(R.id.homeScore)

        fun bind(game: GameInfo, isQueued: Boolean) {
            statusBadge.text = game.statusLabel.uppercase()
            statusBadge.setTextColor(
                when (game.status) {
                    "live" -> Color.parseColor("#EF4444")
                    "final" -> Color.parseColor("#8B949E")
                    else -> Color.parseColor("#60A5FA")
                }
            )
            queuedBadge.visibility = if (isQueued) View.VISIBLE else View.GONE
            clutchPill.visibility = if (game.isClutch()) View.VISIBLE else View.GONE

            awayCode.text = game.awayTeam.tricode
            awayName.text = game.awayTeam.displayName()
            awayRecord.text = game.awayTeam.record
            awayScore.text = if (game.status == "upcoming") "—" else game.awayTeam.score.toString()

            homeCode.text = game.homeTeam.tricode
            homeName.text = game.homeTeam.displayName()
            homeRecord.text = game.homeTeam.record
            homeScore.text = if (game.status == "upcoming") "—" else game.homeTeam.score.toString()

            itemView.setOnClickListener { onWatchGame(game) }
            itemView.setOnLongClickListener {
                onToggleQueue(game)
                true
            }
            itemView.setOnKeyListener { _, keyCode, event ->
                if (event.action == KeyEvent.ACTION_DOWN &&
                    (keyCode == KeyEvent.KEYCODE_M || keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE)
                ) {
                    onToggleQueue(game)
                    true
                } else {
                    false
                }
            }
        }
    }
}
