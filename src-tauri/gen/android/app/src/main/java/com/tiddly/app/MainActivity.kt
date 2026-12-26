package com.tiddly.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    // A restored activity gets its first intent again, which was handled then.
    if (savedInstanceState == null) intent = shareLink(intent)
    super.onCreate(savedInstanceState)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(shareLink(intent))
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
