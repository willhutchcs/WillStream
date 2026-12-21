package com.willstream.tv

import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.URI
import java.util.concurrent.TimeUnit

data class TvAppUpdate(
    val versionName: String,
    val tagName: String,
    val assetName: String,
    val downloadUrl: String,
    val sizeBytes: Long,
)

sealed class UpdateCheckResult {
    data class Available(val update: TvAppUpdate) : UpdateCheckResult()
    data class UpToDate(val latestVersion: String) : UpdateCheckResult()
    data class MissingBuildAsset(val versionName: String, val assetName: String) : UpdateCheckResult()
    object NoRelease : UpdateCheckResult()
}

object GitHubAppUpdater {
    private const val MAX_APK_BYTES = 150L * 1024L * 1024L
    private val releaseApi
        get() = "https://api.github.com/repos/${BuildConfig.UPDATE_REPOSITORY_OWNER}/${BuildConfig.UPDATE_REPOSITORY_NAME}/releases/latest"

    private val client = OkHttpClient.Builder()
        .callTimeout(90, TimeUnit.SECONDS)
        .build()

    fun checkForUpdate(currentVersion: String, expectedAssetName: String, accessToken: String): UpdateCheckResult {
        val request = Request.Builder()
            .url(releaseApi)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "WillStream-TV")
            .header("Authorization", "Bearer ${accessToken.trim()}")
            .get()
            .build()

        client.newCall(request).execute().use { response ->
            if (response.code == 404) return UpdateCheckResult.NoRelease
            if (!response.isSuccessful) {
                throw IOException("GitHub returned HTTP ${response.code}.")
            }

            val json = JSONObject(response.body?.string() ?: throw IOException("GitHub returned an empty release."))
            val tagName = json.optString("tag_name").trim()
            val versionName = tagName.removePrefix("v").removePrefix("V")
                .substringBefore('+').substringBefore('-')
            val latestParts = parseVersion(tagName)
                ?: throw IOException("Release tag must use vMAJOR.MINOR.PATCH, for example v1.1.4.")
            val currentParts = parseVersion(currentVersion)
                ?: throw IOException("Installed app version is not a valid MAJOR.MINOR.PATCH version.")

            if (compareVersions(latestParts, currentParts) <= 0) {
                return UpdateCheckResult.UpToDate(versionName)
            }

            val assets = json.optJSONArray("assets")
            var downloadUrl: String? = null
            var sizeBytes = 0L
            if (assets != null) {
                for (index in 0 until assets.length()) {
                    val asset = assets.optJSONObject(index) ?: continue
                    if (asset.optString("name") == expectedAssetName) {
                        downloadUrl = asset.optString("url")
                        sizeBytes = asset.optLong("size", 0L)
                        break
                    }
                }
            }

            if (downloadUrl.isNullOrBlank()) {
                return UpdateCheckResult.MissingBuildAsset(versionName, expectedAssetName)
            }
            if (!isReleaseAssetApiUrl(downloadUrl)) {
                throw IOException("GitHub returned an unexpected APK API URL.")
            }
            if (sizeBytes > MAX_APK_BYTES) throw IOException("The APK release asset is too large to download.")

            return UpdateCheckResult.Available(
                TvAppUpdate(versionName, tagName, expectedAssetName, downloadUrl, sizeBytes)
            )
        }
    }

    fun download(update: TvAppUpdate, cacheDir: File, accessToken: String, onProgress: (Int) -> Unit): File {
        if (!isReleaseAssetApiUrl(update.downloadUrl)) {
            throw IOException("Refusing to download an APK from an unexpected GitHub API URL.")
        }

        val request = Request.Builder()
            .url(update.downloadUrl)
            .header("Accept", "application/octet-stream")
            .header("User-Agent", "WillStream-TV")
            .header("Authorization", "Bearer ${accessToken.trim()}")
            .get()
            .build()

        val updateDir = File(cacheDir, "updates")
        if (!updateDir.exists() && !updateDir.mkdirs()) throw IOException("Could not create the update cache.")
        val partialFile = File(updateDir, "willstream-tv-update.apk.part")
        val apkFile = File(updateDir, "willstream-tv-update.apk")

        try {
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw IOException("APK download returned HTTP ${response.code}.")
                val body = response.body ?: throw IOException("GitHub returned an empty APK download.")
                val contentLength = body.contentLength()
                if (contentLength > MAX_APK_BYTES || update.sizeBytes > MAX_APK_BYTES) {
                    throw IOException("The APK is too large to download.")
                }

                var downloaded = 0L
                body.byteStream().use { input ->
                    FileOutputStream(partialFile).use { output ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            val read = input.read(buffer)
                            if (read < 0) break
                            downloaded += read
                            if (downloaded > MAX_APK_BYTES) throw IOException("The APK is too large to download.")
                            output.write(buffer, 0, read)
                            if (contentLength > 0L) {
                                onProgress(((downloaded * 100L) / contentLength).toInt().coerceIn(0, 100))
                            }
                        }
                        output.fd.sync()
                    }
                }

                if (downloaded == 0L) throw IOException("GitHub returned an empty APK download.")
                if (contentLength > 0L && downloaded != contentLength) {
                    throw IOException("The APK download was incomplete.")
                }
                if (update.sizeBytes > 0L && downloaded != update.sizeBytes) {
                    throw IOException("The downloaded APK size did not match the GitHub release asset.")
                }
            }

            if (apkFile.exists() && !apkFile.delete()) throw IOException("Could not replace the cached APK.")
            if (!partialFile.renameTo(apkFile)) throw IOException("Could not finalize the downloaded APK.")
            return apkFile
        } catch (error: Exception) {
            partialFile.delete()
            throw error
        }
    }

    private fun isReleaseAssetApiUrl(rawUrl: String): Boolean {
        val uri = try {
            URI(rawUrl)
        } catch (_: Exception) {
            return false
        }
        val assetPrefix = "/repos/${BuildConfig.UPDATE_REPOSITORY_OWNER}/${BuildConfig.UPDATE_REPOSITORY_NAME}/releases/assets/"
        val assetId = uri.path.removePrefix(assetPrefix)
        return uri.scheme == "https" &&
            uri.host == "api.github.com" &&
            uri.path.startsWith(assetPrefix) &&
            assetId.matches(Regex("\\d+")) &&
            uri.rawQuery == null &&
            uri.rawFragment == null
    }

    private fun parseVersion(raw: String): List<Int>? {
        val normalized = raw.trim().removePrefix("v").removePrefix("V")
            .substringBefore('+').substringBefore('-')
        val match = Regex("^(\\d+)\\.(\\d+)\\.(\\d+)$").matchEntire(normalized) ?: return null
        return match.groupValues.drop(1).mapNotNull { it.toIntOrNull() }.takeIf { it.size == 3 }
    }

    private fun compareVersions(left: List<Int>, right: List<Int>): Int {
        for (index in 0..2) {
            val comparison = left[index].compareTo(right[index])
            if (comparison != 0) return comparison
        }
        return 0
    }
}
