package com.tiddly.app

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.ByteArrayOutputStream
import kotlin.math.roundToInt

@InvokeArg
class BrowserBounds {
  var x = 0.0
  var y = 0.0
  var width = 0.0
  var height = 0.0
}

/** `Act` in browser/mod.rs. */
@InvokeArg
class BrowserAct {
  lateinit var action: String
  var url = ""
  var script = ""
  var to = ""
  var bounds: BrowserBounds? = null
  var events: Channel? = null
}

/** A web page over the app's own webview. It has no Tauri bridge, only `ipc.postMessage`. */
@TauriPlugin
class BrowserPlugin(private val activity: Activity) : Plugin(activity) {
  private lateinit var app: WebView
  private var view: WebView? = null
  private var events: Channel? = null

  override fun load(webView: WebView) {
    app = webView
  }

  @Command
  fun act(invoke: Invoke) {
    val args = invoke.parseArgs(BrowserAct::class.java)
    activity.runOnUiThread {
      try {
        val answer = JSObject()
        when (args.action) {
          "open" -> open(args)
          "place" -> place(args.bounds)
          "go" -> when (args.to) {
            "back" -> view?.goBack()
            "forward" -> view?.goForward()
            else -> view?.reload()
          }
          "run" -> view?.evaluateJavascript(args.script, null)
          "snapshot" -> answer.put("png", snapshot())
          "close" -> close()
        }
        invoke.resolve(answer)
      } catch (error: Exception) {
        invoke.reject(error.message ?: "The page view failed")
      }
    }
  }

  private fun open(args: BrowserAct) {
    events = args.events
    val page = view ?: create(args.script).also { view = it }
    place(args.bounds)
    page.loadUrl(args.url)
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun create(script: String): WebView {
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) ||
      !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
    ) {
      throw IllegalStateException("Update Android System WebView to open web pages")
    }
    val page = WebView(activity)
    page.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      allowFileAccess = false
      allowContentAccess = false
      useWideViewPort = true
      loadWithOverviewMode = true
      builtInZoomControls = true
      displayZoomControls = false
    }
    val everywhere = setOf("*")
    WebViewCompat.addWebMessageListener(page, "ipc", everywhere) { from, message, _, isMainFrame, _ ->
      val text = message.data
      val url = from.url
      if (isMainFrame && text != null && url != null) emit("message", "url" to url, "text" to text)
    }
    WebViewCompat.addDocumentStartJavaScript(page, script, everywhere)
    page.webViewClient = object : WebViewClient() {
      /** Web pages only: other links could open files or start other apps. */
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
        request.url.scheme != "https" && request.url.scheme != "http"

      override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) = emit("loading", "url" to url)

      override fun onPageFinished(view: WebView, url: String) = emit("loaded", "url" to url)
    }
    page.webChromeClient = object : WebChromeClient() {
      override fun onReceivedTitle(view: WebView, title: String?) = emit("title", "title" to (title ?: ""))
    }
    (app.parent as ViewGroup).addView(page, FrameLayout.LayoutParams(0, 0))
    return page
  }

  private fun emit(type: String, vararg fields: Pair<String, String>) {
    val event = JSObject()
    event.put("type", type)
    fields.forEach { (name, value) -> event.put(name, value) }
    events?.send(event)
  }

  /** `bounds` are CSS pixels of the app's page. Null hides the view. */
  private fun place(bounds: BrowserBounds?) {
    val page = view ?: return
    page.visibility = if (bounds == null) View.GONE else View.VISIBLE
    if (bounds == null) return
    val density = activity.resources.displayMetrics.density
    val px = { value: Double -> (value * density).roundToInt() }
    page.layoutParams = FrameLayout.LayoutParams(px(bounds.width), px(bounds.height)).apply {
      // The parent's padding already moves this view as it moves the app's.
      leftMargin = px(bounds.x)
      topMargin = px(bounds.y)
    }
  }

  private fun snapshot(): String {
    val page = view ?: throw IllegalStateException("No page is open")
    val bitmap = Bitmap.createBitmap(page.width, page.height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    // A webview draws its whole page, from the top.
    canvas.translate(-page.scrollX.toFloat(), -page.scrollY.toFloat())
    page.draw(canvas)
    val png = ByteArrayOutputStream()
    bitmap.compress(Bitmap.CompressFormat.PNG, 100, png)
    bitmap.recycle()
    return Base64.encodeToString(png.toByteArray(), Base64.NO_WRAP)
  }

  private fun close() {
    val page = view ?: return
    view = null
    (page.parent as? ViewGroup)?.removeView(page)
    page.destroy()
  }
}
