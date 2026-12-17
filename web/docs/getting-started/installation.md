---
sidebar_position: 1
description: "Install Tiddly on macOS, Windows, Linux, iOS or Android, or build it from source."
---

# Install Tiddly

Tiddly runs on macOS, Windows, Linux, iOS and Android. The current version is 0.1.

## Download

Get Tiddly for your system from the [download page](/download/). The iOS and Android apps are in preview. On Android, install Tiddly from the APK file. The App Store and Google Play listings are not live yet.

## Build from source

You need Node.js 24 and Rust 1.94. The versions are in `mise.toml` at the root of the repository.

1. Clone the repository:

   ```bash
   git clone https://github.com/Ziinc/tiddly.git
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

## Open your first wiki

On a computer:

1. Click **Open Wiki…**.
2. Select a folder.

If the folder is empty, Tiddly creates a new wiki with a `GettingStarted` tiddler. If the folder already holds a wiki, Tiddly opens it as it is.

On a phone, Tiddly opens a wiki called "My Wiki" the first time it starts.
