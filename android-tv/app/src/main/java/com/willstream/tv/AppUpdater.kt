package com.willstream.tv

import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

data class TvAppUpdate(
    val versionName: String,
    val tagName: String,
    val assetName: String,
    val downloadUrl: String,
    val apiUrl: String,
    val digest: String,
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
        val token = accessToken.trim()
        val requestBuilder = Request.Builder()
            .url(releaseApi)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "WillStream-TV")
            .get()
        if (token.isNotEmpty()) requestBuilder.header("Authorization", "Bearer $token")

        client.newCall(requestBuilder.build()).execute().use { response ->
            if (response.code == 404) return UpdateCheckResult.NoRelease
            if (!response.isSuccessful) {
                throw IOException("GitHub returned HTTP ${response.code}.")
            }

            val json = JSONObject(response.body?.string() ?: throw IOException("GitHub returned an empty release."))
            val tagName = json.optString("tag_name").trim()
            val versionName = tagName.removePrefix("v").removePrefix("V")
                .substringBefore('+').substringBefore('-')
            val latestParts = parseVersion(tagName)
                ?: throw IOException("Release tag must use vMAJOR.MINOR.PATCH, for example v1.2.0.")
            val currentParts = parseVersion(currentVersion)
                ?: throw IOException("Installed app version is not a valid MAJOR.MINOR.PATCH version.")

            if (compareVersions(latestParts, currentParts) <= 0) {
                return UpdateCheckResult.UpToDate(versionName)
            }

            val assets = json.optJSONArray("assets")
            var downloadUrl = ""
            var apiUrl = ""
            var digest = ""
            var sizeBytes = 0L
            if (assets != null) {
                for (index in 0 until assets.length()) {
                    val asset = assets.optJSONObject(index) ?: continue
                    if (asset.optString("name") == expectedAssetName) {
                        downloadUrl = asset.optString("browser_download_url").trim()
                        apiUrl = asset.optString("url").trim()
                        digest = asset.optString("digest").trim()
                        sizeBytes = asset.optLong("size", 0L)
                        break
                    }
                }
            }

            if (downloadUrl.isBlank() && apiUrl.isBlank()) {
                return UpdateCheckResult.MissingBuildAsset(versionName, expectedAssetName)
            }
            val useBrowserUrl = isReleaseDownloadUrl(downloadUrl)
            if (!useBrowserUrl && !isReleaseAssetApiUrl(apiUrl)) {
                throw IOException("GitHub returned an unexpected APK download URL.")
            }
            if (sizeBytes > MAX_APK_BYTES) throw IOException("The APK release asset is too large to download.")

            return UpdateCheckResult.Available(
                TvAppUpdate(
                    versionName = versionName,
                    tagName = tagName,
                    assetName = expectedAssetName,
                    downloadUrl = if (useBrowserUrl) downloadUrl else apiUrl,
                    apiUrl = apiUrl,
                    digest = digest,
                    sizeBytes = sizeBytes,
                )
            )
        }
    }

    fun download(update: TvAppUpdate, cacheDir: File, accessToken: String, onProgress: (Int) -> Unit): File {
        val usingApi = !isReleaseDownloadUrl(update.downloadUrl)
        if (usingApi && !isReleaseAssetApiUrl(update.downloadUrl)) {
            throw IOException("Refusing to download an APK from an unexpected GitHub URL.")
        }

        val token = accessToken.trim()
        val requestBuilder = Request.Builder()
            .url(update.downloadUrl)
            .header("User-Agent", "WillStream-TV")
            .get()
        if (usingApi) requestBuilder.header("Accept", "application/octet-stream")
        if (token.isNotEmpty()) requestBuilder.header("Authorization", "Bearer $token")

        val updateDir = File(cacheDir, "updates")
        if (!updateDir.exists() && !updateDir.mkdirs()) throw IOException("Could not create the update cache.")
        val partialFile = File(updateDir, "willstream-tv-update.apk.part")
        val apkFile = File(updateDir, "willstream-tv-update.apk")

        try {
            client.newCall(requestBuilder.build()).execute().use { response ->
                if (!response.isSuccessful) throw IOException("APK download returned HTTP ${response.code}.")
                val body = response.body ?: throw IOException("GitHub returned an empty APK download.")
                val contentLength = body.contentLength()
                if (contentLength > MAX_APK_BYTES || update.sizeBytes > MAX_APK_BYTES) {
                    throw IOException("The APK is too large to download.")
                }

                val digest = MessageDigest.getInstance("SHA-256")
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
                            digest.update(buffer, 0, read)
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
                val expectedSha = parseSha256Digest(update.digest)
                if (expectedSha != null) {
                    val actualSha = digest.digest().joinToString("") { "%02x".format(it) }
                    if (!actualSha.equals(expectedSha, ignoreCase = true)) {
                        throw IOException("The downloaded APK checksum did not match the GitHub release asset.")
                    }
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

    private fun parseSha256Digest(raw: String): String? {
        val hex = raw.trim().lowercase().removePrefix("sha256:")
        return hex.takeIf { Regex("[0-9a-f]{64}").matches(it) }
    }

    private fun isReleaseDownloadUrl(rawUrl: String): Boolean {
        val uri = try {
            URI(rawUrl)
        } catch (_: Exception) {
            return false
        }
        val prefix = "/${BuildConfig.UPDATE_REPOSITORY_OWNER}/${BuildConfig.UPDATE_REPOSITORY_NAME}/releases/download/"
        return uri.scheme == "https" &&
            uri.host == "github.com" &&
            uri.path.startsWith(prefix) &&
            uri.rawQuery == null &&
            uri.rawFragment == null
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
