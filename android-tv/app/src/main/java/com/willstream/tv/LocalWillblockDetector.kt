package com.willstream.tv

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import android.graphics.Bitmap
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.nio.FloatBuffer
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.math.exp
import kotlin.math.max

class LocalWillblockDetector(private val context: Context, private val http: OkHttpClient) {

    private val env: OrtEnvironment by lazy { OrtEnvironment.getEnvironment() }
    private val sessions = ConcurrentHashMap<String, OrtSession>()
    private val attemptedDownloads = ConcurrentHashMap.newKeySet<String>()
    private val threshold = 0.6

    fun modelFileNameForLeague(league: String): String = when (league.trim().lowercase()) {
        "nba", "ncaam", "ncaaw" -> "nba_vs_ad.int8.onnx"
        "nfl", "ncaaf" -> "american_football_vs_ad.int8.onnx"
        "nhl" -> "hockey_vs_ad.int8.onnx"
        "mlb" -> "baseball_vs_ad.int8.onnx"
        "soccer" -> "soccer_vs_ad.int8.onnx"
        "mma" -> "combat_sports_vs_ad.int8.onnx"
        "golf" -> "golf_vs_ad.int8.onnx"
        "tennis" -> "tennis_vs_ad.int8.onnx"
        "racing" -> "motorsports_vs_ad.int8.onnx"
        else -> "nba_vs_ad.int8.onnx"
    }

    fun isBundledModelAvailable(league: String): Boolean {
        val fileName = modelFileNameForLeague(league)
        val cached = File(File(context.filesDir, "willblock"), fileName)
        if (cached.isFile && cached.length() > 100_000L) return true
        return try {
            context.assets.open("willblock/$fileName").close()
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun resolveModelFile(fileName: String): File? {
        val dir = File(context.filesDir, "willblock")
        if (!dir.exists()) dir.mkdirs()
        val cached = File(dir, fileName)
        if (cached.isFile && cached.length() > 100_000L) return cached

        // Copy bundled asset if present (nba_vs_ad.int8.onnx is bundled in APK).
        try {
            context.assets.open("willblock/$fileName").use { input ->
                val tmp = File(dir, "$fileName.tmp")
                FileOutputStream(tmp).use { output -> input.copyTo(output) }
                tmp.renameTo(cached)
                return cached
            }
        } catch (_: Exception) {
            // Not bundled in APK assets; try lazy download once per session.
        }

        if (!attemptedDownloads.add(fileName)) return null
        return try {
            val url = "https://raw.githubusercontent.com/${BuildConfig.UPDATE_REPOSITORY_OWNER}/${BuildConfig.UPDATE_REPOSITORY_NAME}/main/willblock/$fileName"
            val client = http.newBuilder().callTimeout(30, TimeUnit.SECONDS).build()
            val req = Request.Builder().url(url).get().build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return null
                val body = res.body ?: return null
                val tmp = File(dir, "$fileName.part")
                body.byteStream().use { input ->
                    FileOutputStream(tmp).use { output -> input.copyTo(output) }
                }
                if (tmp.length() > 100_000L) {
                    if (cached.exists()) cached.delete()
                    tmp.renameTo(cached)
                    cached
                } else {
                    tmp.delete()
                    null
                }
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun getOrLoadSession(league: String): OrtSession? {
        val fileName = modelFileNameForLeague(league)
        sessions[fileName]?.let { return it }
        val file = resolveModelFile(fileName) ?: return null
        return synchronized(this) {
            sessions[fileName]?.let { return@synchronized it }
            val opts = OrtSession.SessionOptions().apply {
                setIntraOpNumThreads(2)
            }
            val created = env.createSession(file.absolutePath, opts)
            sessions[fileName] = created
            created
        }
    }

    fun classifyBitmap(bmp: Bitmap, league: String): WillblockPrediction {
        return try {
            val session = getOrLoadSession(league)
                ?: return WillblockPrediction(false, false, "game", 0.0, 1.0, "Model not downloaded")
            val w = INPUT_SIZE
            val h = INPUT_SIZE
            val scaled = if (bmp.width == w && bmp.height == h) bmp else Bitmap.createScaledBitmap(bmp, w, h, true)
            val planeSize = w * h
            val pixels = IntArray(planeSize)
            scaled.getPixels(pixels, 0, w, 0, 0, w, h)
            if (scaled !== bmp) scaled.recycle()

            val chw = FloatArray(3 * planeSize)
            for (i in 0 until planeSize) {
                val p = pixels[i]
                chw[i] = ((p ushr 16) and 0xFF) / 255f
                chw[planeSize + i] = ((p ushr 8) and 0xFF) / 255f
                chw[planeSize * 2 + i] = (p and 0xFF) / 255f
            }

            val inputName = session.inputNames.firstOrNull() ?: "input"
            val shape = longArrayOf(1L, 3L, h.toLong(), w.toLong())
            OnnxTensor.createTensor(env, FloatBuffer.wrap(chw), shape).use { tensor ->
                session.run(mapOf(inputName to tensor)).use { result ->
                    val outTensor = result[0] as? OnnxTensor
                        ?: return WillblockPrediction(false, false, "game", 0.0, 1.0, "Unexpected output")
                    val logits = outTensor.floatBuffer
                    if (logits.remaining() < 2) {
                        return WillblockPrediction(false, false, "game", 0.0, 1.0, "Unexpected output shape")
                    }
                    val adLogit = logits.get(0).toDouble()
                    val gameLogit = logits.get(1).toDouble()
                    val m = max(adLogit, gameLogit)
                    val expAd = exp(adLogit - m)
                    val expGame = exp(gameLogit - m)
                    val sum = (expAd + expGame).takeIf { it > 0.0 } ?: 1.0
                    val adConf = expAd / sum
                    val gameConf = expGame / sum
                    val isAd = adConf > gameConf && adConf >= threshold
                    WillblockPrediction(
                        ok = true,
                        isAd = isAd,
                        label = if (isAd) "ad" else "game",
                        adConfidence = adConf,
                        gameConfidence = gameConf
                    )
                }
            }
        } catch (e: Exception) {
            WillblockPrediction(false, false, "game", 0.0, 1.0, e.message ?: "Inference failed")
        }
    }

    fun close() {
        for (s in sessions.values) {
            try { s.close() } catch (_: Exception) {}
        }
        sessions.clear()
    }

    companion object {
        const val INPUT_SIZE = 224
    }
}
