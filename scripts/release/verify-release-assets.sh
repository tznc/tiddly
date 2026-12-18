#!/usr/bin/env bash
# Checks a release has every asset the release workflow builds. These are the
# file names the download page links to (web/src/lib/downloads.ts), so keep
# the two lists in step.
# Usage: verify-release-assets.sh VERSION < asset-names
# Prints each missing asset and exits 1 if any are missing.
set -euo pipefail

v=${1:-}
[ -n "$v" ] || { echo "usage: verify-release-assets.sh VERSION < asset-names" >&2; exit 2; }

required=(
  "tiddly_${v}_aarch64.dmg"
  "tiddly_${v}_x64.dmg"
  "tiddly_${v}_x64-setup.exe"
  "tiddly_${v}_x64_en-US.msi"
  "tiddly_${v}_amd64.AppImage"
  "tiddly_${v}_amd64.deb"
  "tiddly-${v}-1.x86_64.rpm"
  "tiddly_${v}_universal.apk"
  # The web app the Pages deploy serves under /_app/ (fetch-web-app.sh).
  "tiddly-web_${v}.tar.gz"
)

attached=$(cat)
missing=0
for asset in "${required[@]}"; do
  if ! grep -qxF "$asset" <<<"$attached"; then
    echo "$asset"
    missing=1
  fi
done
exit "$missing"
