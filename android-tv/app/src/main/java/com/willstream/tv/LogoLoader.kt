package com.willstream.tv

import android.content.Context
import android.view.View
import android.widget.ImageView
import android.widget.TextView
import coil.ImageLoader
import coil.decode.SvgDecoder
import coil.load

object TeamLogoLoader {
    @Volatile
    private var imageLoader: ImageLoader? = null

    private fun loader(context: Context): ImageLoader {
        val existing = imageLoader
        if (existing != null) return existing
        synchronized(this) {
            val cached = imageLoader
            if (cached != null) return cached
            val created = ImageLoader.Builder(context.applicationContext)
                .components { add(SvgDecoder.Factory()) }
                .build()
            imageLoader = created
            return created
        }
    }

    fun teamCode(team: TeamInfo?): String {
        val raw = (team?.tricode ?: team?.name ?: team?.city ?: "?").trim()
        if (raw.isEmpty()) return "?"
        if (raw.length <= 5) return raw.uppercase()
        return monogramFor(raw)
    }

    fun monogramFor(text: String): String {
        val raw = text.trim()
        if (raw.isEmpty()) return "?"
        val words = raw.split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (words.size > 1 && raw.length > 4) {
            return words.take(3).map { it.first() }.joinToString("").uppercase()
        }
        return raw.take(4).uppercase()
    }

    fun teamMonogram(team: TeamInfo?): String =
        monogramFor(team?.tricode ?: team?.name ?: team?.city ?: "?")

    fun load(imageView: ImageView, fallback: TextView?, url: String, fallbackText: String) {
        val clean = url.trim()
        if (clean.isBlank()) {
            imageView.setImageDrawable(null)
            imageView.visibility = View.INVISIBLE
            if (fallback != null) {
                fallback.text = fallbackText
                fallback.visibility = View.VISIBLE
            }
            return
        }
        imageView.setImageDrawable(null)
        imageView.visibility = View.VISIBLE
        fallback?.visibility = View.INVISIBLE
        imageView.load(clean, loader(imageView.context)) {
            crossfade(150)
            listener(onError = { _, _ ->
                imageView.setImageDrawable(null)
                imageView.visibility = View.INVISIBLE
                if (fallback != null) {
                    fallback.text = fallbackText
                    fallback.visibility = View.VISIBLE
                }
            })
        }
    }
}
