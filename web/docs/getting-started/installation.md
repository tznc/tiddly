---
sidebar_position: 1
description: "Install Tiddly on macOS, Windows, Linux, iOS or Android, or build it from source."
---

# Install Tiddly

Tiddly runs on macOS, Windows, Linux, iOS and Android.

## Download

Get Tiddly for your system from the [download page](/download/). The iOS and Android apps are in preview. On Android, install Tiddly from the APK file. The App Store and Google Play listings are not live yet.

## Open a wiki

On desktop, [open a copy of an existing folder](../guides/open-tiddlywiki-folder.md), [transfer content from an HTML wiki](../guides/single-file-tiddlywiki.md) or [create a practice wiki](../tutorials/first-wiki.md). On a phone, Tiddly opens **My Wiki** on first launch.

## Build from source

You need Node.js 24 and Rust 1.94. The versions are in `mise.toml` at the root of the repository.

1. Clone the repository:

   ```bash
   git clone https://github.com/tznc/tiddly.git
   cd tiddly
   ```

2. Install the dependencies:

   ```bash
   npm ci
   ```

3. Start the app on your computer:

   ```bash
   npm run tauri dev
   ```

To run Tiddly on a phone, you also need Xcode for iOS or the Android SDK for Android. Then run `npm run tauri ios dev` or `npm run tauri android dev`.
