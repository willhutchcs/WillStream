package com.willstream.tv

import android.app.Dialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

fun saveDiagnosticReportToFiles(context: Context, rawReport: String, includeTimestampedDownload: Boolean = true): String {
    val content = rawReport.ifBlank { "No stream diagnostic report has been saved yet." }.replace("\\/", "/")
    val savedPaths = ArrayList<String>()

    // 1. Always keep a predictable latest file inside app external files (no permission needed on any Android/Fire OS)
    try {
        val extDir = context.getExternalFilesDir(null)
        if (extDir != null) {
            extDir.mkdirs()
            val latestFile = File(extDir, "last-stream-diagnostic.json")
            latestFile.writeText(content, Charsets.UTF_8)
            savedPaths.add(latestFile.absolutePath)
        }
    } catch (_: Exception) {
    }

    // 2. Also export a timestamped copy into public Downloads so Material Files / USB / PC users can grab it easily
    if (includeTimestampedDownload) {
        val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
        val fileName = "willstream-diagnostic-$stamp.json"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, fileName)
                    put(MediaStore.Downloads.MIME_TYPE, "application/json")
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val resolver = context.contentResolver
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                if (uri != null) {
                    resolver.openOutputStream(uri)?.use { os ->
                        os.write(content.toByteArray(Charsets.UTF_8))
                    }
                    values.clear()
                    values.put(MediaStore.Downloads.IS_PENDING, 0)
                    resolver.update(uri, values, null, null)
                    savedPaths.add("Download/$fileName")
                }
            } catch (_: Exception) {
            }
        } else {
            try {
                @Suppress("DEPRECATION")
                val dlDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                if (dlDir != null) {
                    dlDir.mkdirs()
                    val out = File(dlDir, fileName)
                    out.writeText(content, Charsets.UTF_8)
                    savedPaths.add(out.absolutePath)
                }
            } catch (_: Exception) {
            }
        }
    }

    return savedPaths.joinToString(" & ").ifBlank { "Could not write diagnostic file" }
}

private fun formatDiagnosticsForTv(report: String): String {
    if (report.isBlank()) return "No stream diagnostic report has been saved yet."
    return try {
        val root = JSONObject(report)
        val sb = StringBuilder()
        sb.appendLine("=== SUMMARY ===")
        sb.appendLine("Game: ${root.optString("game", "?")} (${root.optString("league", "")})")
        sb.appendLine("Outcome: ${root.optString("outcome", "?")}   Candidates: ${root.optInt("candidateCount", 0)}")
        val topErr = root.optString("error", "")
        if (topErr.isNotBlank()) sb.appendLine("Error: $topErr")
        val kw = root.optJSONArray("keywords")
        if (kw != null) {
            val kws = (0 until kw.length()).map { kw.optString(it) }
            sb.appendLine("Keywords: ${kws.joinToString(", ")}")
        }
        sb.appendLine("AutoCatalog: ${root.optBoolean("autoCatalogEnabled", false)}   Sources: ${root.optInt("sourceCount", 0)}")

        val sources = root.optJSONArray("sources")
        if (sources != null && sources.length() > 0) {
            sb.appendLine()
            sb.appendLine("--- SOURCES ---")
            for (i in 0 until sources.length()) {
                val s = sources.optJSONObject(i) ?: continue
                val name = s.optString("name", s.optString("url", "?"))
                val status = s.optInt("httpStatus", 0)
                val htmlLen = s.optInt("htmlLength", 0)
                val rawA = s.optInt("rawAnchors", 0)
                val safeA = s.optInt("safeAnchors", 0)
                val matches = s.optInt("matches", 0)
                sb.appendLine("[$i] $name (${s.optString("url", "")})")
                sb.appendLine("    HTTP=$status  html=${htmlLen}B  raw=$rawA  safe=$safeA  matched=$matches  dyn=${s.optBoolean("dynamicShell")}  cache=${s.optBoolean("fromCache")}")
                val err = s.optString("error", "")
                if (err.isNotBlank()) sb.appendLine("    ERROR: $err")
                val gate = s.optString("detectedGate", "")
                if (gate.isNotBlank()) sb.appendLine("    GATE: $gate")
                val redir = s.optString("blockedRedirect", "")
                if (redir.isNotBlank()) sb.appendLine("    BLOCKED REDIRECT: $redir")
                val jsonEp = s.optString("jsonCatalogEndpoint", "")
                if (jsonEp.isNotBlank()) sb.appendLine("    JSON catalog: $jsonEp")
                appendStringArray(sb, "    Matched URLs", s.optJSONArray("matchedUrls"), 4)
                appendStringArray(sb, "    Rejected", s.optJSONArray("rejectedSamples"), 5)
                appendStringArray(sb, "    Unmatched sample", s.optJSONArray("unmatchedSamples"), 6)
                val prev = s.optString("htmlPreview", "")
                if (prev.isNotBlank()) sb.appendLine("    HTML preview: ${prev.take(240)}")
            }
        }

        val wvScrapes = root.optJSONArray("webViewScrapes")
        if (wvScrapes != null && wvScrapes.length() > 0) {
            sb.appendLine()
            sb.appendLine("--- WEBVIEW SITE FALLBACK ---")
            for (i in 0 until wvScrapes.length()) {
                val w = wvScrapes.optJSONObject(i) ?: continue
                sb.appendLine("[$i] ${w.optString("site", "")} -> ${w.optString("finalUrl", w.optString("url", ""))}")
                sb.appendLine("    html=${w.optInt("htmlLength", 0)}B  raw=${w.optInt("rawAnchors", 0)}  safe=${w.optInt("safeAnchors", 0)}  matches=${w.optInt("matches", 0)}")
                val err = w.optString("error", "")
                if (err.isNotBlank()) sb.appendLine("    ERROR: $err")
                val gate = w.optString("gate", "")
                if (gate.isNotBlank()) sb.appendLine("    GATE: $gate")
                appendStringArray(sb, "    Blocked navs", w.optJSONArray("blockedNavs"), 4)
                appendStringArray(sb, "    Unmatched sample", w.optJSONArray("unmatchedSamples"), 5)
                val prev = w.optString("htmlPreview", "")
                if (prev.isNotBlank()) sb.appendLine("    HTML preview: ${prev.take(220)}")
            }
        }

        val extracts = root.optJSONArray("pageExtracts")
        if (extracts != null && extracts.length() > 0) {
            sb.appendLine()
            sb.appendLine("--- PAGE IFRAME EXTRACTS ---")
            for (i in 0 until extracts.length()) {
                val p = extracts.optJSONObject(i) ?: continue
                sb.appendLine("[$i] ${p.optString("site", "")}: ${p.optString("pageUrl", "")}")
                sb.appendLine("    HTTP=${p.optInt("httpStatus", 0)}  html=${p.optInt("htmlLength", 0)}B  staticCands=${p.optInt("staticCandidates", 0)}  pLinks=${p.optInt("playerLinks", 0)}  direct=${p.optBoolean("directPlayer")}  assembled=${p.optInt("assembledTargets", 0)}")
                val err = p.optString("error", "")
                if (err.isNotBlank()) sb.appendLine("    ERROR: $err")
                val gate = p.optString("detectedGate", "")
                if (gate.isNotBlank()) sb.appendLine("    GATE: $gate")
                appendStringArray(sb, "    Raw iframes", p.optJSONArray("rawIframeUrls"), 5)
                appendStringArray(sb, "    Filtered", p.optJSONArray("filteredReasons"), 5)
                val wv = p.optJSONObject("webViewExtract")
                if (wv != null) {
                    sb.appendLine("    WebView extract: final=${wv.optString("finalUrl", "")} html=${wv.optInt("htmlLength", 0)}B domFrames=${wv.optInt("domFrames", 0)} cands=${wv.optInt("candidates", 0)} err=${wv.optString("error", "")}")
                }
            }
        }

        val probed = root.optJSONArray("probedTargets")
        if (probed != null && probed.length() > 0) {
            sb.appendLine()
            sb.appendLine("--- PROBED STREAMS ---")
            for (i in 0 until probed.length()) {
                val t = probed.optJSONObject(i) ?: continue
                sb.appendLine("[$i] ${t.optString("site", "")}: ${t.optString("embedUrl", "")}")
                sb.appendLine("    ok=${t.optBoolean("ok")}  kind=${t.optString("kind", "")}  bps=${t.optLong("bitrateBps", 0)}  ${t.optLong("elapsedMs", 0)}ms")
                val man = t.optString("manifestUrl", "")
                if (man.isNotBlank()) sb.appendLine("    manifest: $man")
                val err = t.optString("error", "")
                if (err.isNotBlank()) sb.appendLine("    ERROR: $err")
                val note = t.optString("debugNote", "")
                if (note.isNotBlank()) sb.appendLine("    note: $note")
            }
        }

        sb.appendLine()
        sb.appendLine("=== FULL JSON ===")
        sb.append(report.replace("\\/", "/"))
        sb.toString()
    } catch (_: Exception) {
        report
    }
}

private fun appendStringArray(sb: StringBuilder, label: String, arr: JSONArray?, limit: Int) {
    if (arr == null || arr.length() == 0) return
    sb.appendLine("$label:")
    val n = minOf(limit, arr.length())
    for (i in 0 until n) {
        sb.appendLine("      • ${arr.optString(i)}")
    }
    if (arr.length() > n) sb.appendLine("      … +${arr.length() - n} more")
}

fun AppCompatActivity.showStreamDiagnostics(report: String) {
    val safeReport = report.ifBlank { "No stream diagnostic report has been saved yet." }
    val displayReport = formatDiagnosticsForTv(safeReport)
    val density = resources.displayMetrics.density
    fun dp(v: Int): Int = (v * density).toInt()

    val dialog = Dialog(this)
    dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
    dialog.setCancelable(true)

    val root = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setBackgroundResource(R.drawable.panel_bg)
        setPadding(dp(22), dp(18), dp(22), dp(18))
    }

    val headerRow = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
    }
    val titleCol = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
    }
    val titleView = TextView(this).apply {
        text = "Stream Diagnostics"
        textSize = 20f
        setTypeface(null, Typeface.BOLD)
        setTextColor(Color.WHITE)
    }
    val hintView = TextView(this).apply {
        text = "D-pad Left/Right switches buttons • Press Page Down/Up or Down into text to scroll • Back closes"
        textSize = 12f
        setTextColor(Color.parseColor("#A1A1A6"))
    }
    titleCol.addView(titleView)
    titleCol.addView(hintView)
    headerRow.addView(titleCol)
    root.addView(headerRow)

    val secondaryTextColors = ColorStateList(
        arrayOf(intArrayOf(android.R.attr.state_focused), intArrayOf()),
        intArrayOf(Color.parseColor("#0B1220"), Color.WHITE)
    )
    val primaryTextColors = ColorStateList.valueOf(Color.parseColor("#0B1220"))

    fun makeActionBtn(label: String, primary: Boolean = false): Button = Button(this).apply {
        id = View.generateViewId()
        text = label
        textSize = 13f
        isAllCaps = false
        isFocusable = true
        isFocusableInTouchMode = false
        setBackgroundResource(if (primary) R.drawable.btn_primary_selector else R.drawable.btn_selector)
        setTextColor(if (primary) primaryTextColors else secondaryTextColors)
        setPadding(dp(16), dp(8), dp(16), dp(8))
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(40)).apply {
            marginEnd = dp(10)
        }
    }

    val btnPageDown = makeActionBtn("Page Down")
    val btnPageUp = makeActionBtn("Page Up")
    val btnSaveFile = makeActionBtn("Save File")
    val btnCopy = makeActionBtn("Copy JSON", primary = true)
    val btnClose = makeActionBtn("Close")

    val buttonRow = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.START or Gravity.CENTER_VERTICAL
        setPadding(0, dp(12), 0, dp(12))
        addView(btnPageDown)
        addView(btnPageUp)
        addView(btnSaveFile)
        addView(btnCopy)
        addView(btnClose)
    }
    root.addView(buttonRow)

    val textView = TextView(this).apply {
        setPadding(dp(14), dp(12), dp(14), dp(12))
        textSize = 13f
        typeface = Typeface.MONOSPACE
        setTextColor(Color.parseColor("#E5E7EB"))
        setLineSpacing(dp(2).toFloat(), 1.1f)
        setTextIsSelectable(false)
        isFocusable = false
        text = displayReport
    }

    val scrollView = ScrollView(this).apply {
        id = View.generateViewId()
        isFocusable = true
        isFocusableInTouchMode = false
        setBackgroundColor(Color.parseColor("#0A0F1A"))
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        addView(textView)
    }
    root.addView(scrollView)

    fun scrollStep(direction: Int) {
        val step = maxOf(dp(220), (scrollView.height * 0.72f).toInt())
        scrollView.smoothScrollBy(0, direction * step)
    }

    btnPageDown.setOnClickListener { scrollStep(1) }
    btnPageUp.setOnClickListener { scrollStep(-1) }
    btnSaveFile.setOnClickListener {
        val where = saveDiagnosticReportToFiles(this, safeReport, includeTimestampedDownload = true)
        Toast.makeText(this, "Saved diagnostic: $where", Toast.LENGTH_LONG).show()
    }
    btnCopy.setOnClickListener {
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("WillStream diagnostics", safeReport))
        Toast.makeText(this, "Diagnostic report copied", Toast.LENGTH_SHORT).show()
    }
    btnClose.setOnClickListener { dialog.dismiss() }

    val buttons = listOf(btnPageDown, btnPageUp, btnSaveFile, btnCopy, btnClose)
    for (i in buttons.indices) {
        val b = buttons[i]
        b.nextFocusLeftId = buttons[(i - 1 + buttons.size) % buttons.size].id
        b.nextFocusRightId = buttons[(i + 1) % buttons.size].id
        b.nextFocusDownId = scrollView.id
    }
    scrollView.nextFocusUpId = btnPageDown.id
    scrollView.setOnKeyListener { _, keyCode, event ->
        if (event.action == KeyEvent.ACTION_DOWN) {
            when (keyCode) {
                KeyEvent.KEYCODE_DPAD_UP -> {
                    if (scrollView.scrollY <= 0) {
                        btnPageDown.requestFocus()
                        true
                    } else {
                        scrollView.smoothScrollBy(0, -dp(120))
                        true
                    }
                }
                KeyEvent.KEYCODE_DPAD_DOWN -> {
                    scrollView.smoothScrollBy(0, dp(120))
                    true
                }
                KeyEvent.KEYCODE_PAGE_UP, KeyEvent.KEYCODE_MEDIA_REWIND -> {
                    scrollStep(-1)
                    true
                }
                KeyEvent.KEYCODE_PAGE_DOWN, KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                    scrollStep(1)
                    true
                }
                else -> false
            }
        } else false
    }

    dialog.setContentView(root)
    dialog.window?.apply {
        setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        val dm = resources.displayMetrics
        setLayout((dm.widthPixels * 0.92f).toInt(), (dm.heightPixels * 0.88f).toInt())
        clearFlags(WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM)
    }
    dialog.show()
    btnPageDown.post { btnPageDown.requestFocus() }
}
