package com.willstream.tv

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity

fun AppCompatActivity.showStreamDiagnostics(report: String) {
    val safeReport = report.ifBlank { "No stream diagnostic report has been saved yet." }
    val text = TextView(this).apply {
        setPadding(20, 16, 20, 16)
        textSize = 12f
        typeface = android.graphics.Typeface.MONOSPACE
        setTextIsSelectable(true)
        this.text = safeReport
    }
    val scroll = ScrollView(this).apply { addView(text) }
    AlertDialog.Builder(this)
        .setTitle("Stream diagnostics")
        .setView(scroll)
        .setNegativeButton("Close", null)
        .setPositiveButton("Copy report") { _, _ ->
            val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            clipboard.setPrimaryClip(ClipData.newPlainText("WillStream diagnostics", safeReport))
            Toast.makeText(this, "Diagnostic report copied", Toast.LENGTH_SHORT).show()
        }
        .show()
}
