---
sidebar_position: 1
description: "Build and run Tiddly from source on macOS."
---

# Install Tiddly

Tiddly runs on macOS. The current version is 0.1.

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

3. Start the app:

   ```bash
   npm run tauri dev
   ```

## Open your first wiki

1. Click **Open Wiki…**.
2. Select a folder.

If the folder is empty, Tiddly creates a new wiki with a `GettingStarted` tiddler. If the folder already holds a wiki, Tiddly opens it as it is.
