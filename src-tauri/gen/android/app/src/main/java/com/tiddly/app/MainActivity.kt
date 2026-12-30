package com.tiddly.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    // A restored activity gets its first intent again, which was handled then.
    if (savedInstanceState == null) intent = shareLink(intent)
    super.onCreate(savedInstanceState)
    keepClearOfSystemBars()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(shareLink(intent))
  }

  /** Edge to edge puts the page under the status bar, the navigation bar and the keyboard, which take its touches. */
  private fun keepClearOfSystemBars() {
    val covered = WindowInsetsCompat.Type.systemBars() or
      WindowInsetsCompat.Type.displayCutout() or
      WindowInsetsCompat.Type.ime()
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { content, insets ->
      val edges = insets.getInsets(covered)
      content.setPadding(edges.left, edges.top, edges.right, edges.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }

  /** What another app shares, as the link that the app handles on every platform. */
  private fun shareLink(intent: Intent): Intent {
    if (intent.action != Intent.ACTION_SEND) return intent
    val link = Uri.Builder().scheme("tiddly").authority("share")
      .appendQueryParameter("text", intent.getStringExtra(Intent.EXTRA_TEXT) ?: "")
      .appendQueryParameter("title", intent.getStringExtra(Intent.EXTRA_SUBJECT) ?: "")
      .build()
    return Intent(Intent.ACTION_VIEW, link)
  }
}
