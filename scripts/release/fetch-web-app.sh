#!/usr/bin/env bash
# Extracts the web app (the release workflow's tiddly-web_<version>.tar.gz)
# from the latest published release into OUT_DIR, for the Pages deploy, and
# prints the release tag. With no published release, or none with a web app,
# it prints nothing and leaves OUT_DIR absent: the site deploys without the
# app. Any other API error fails, so a deploy never drops the app by accident.
# Usage: fetch-web-app.sh OWNER/REPO OUT_DIR
set -euo pipefail

repo=${1:-}
out=${2:-}
[ -n "$repo" ] && [ -n "$out" ] || { echo "usage: fetch-web-app.sh OWNER/REPO OUT_DIR" >&2; exit 2; }

# releases/latest skips drafts and prereleases.
if ! latest=$(gh api "repos/${repo}/releases/latest" --jq '.tag_name, .assets[].name' 2>"${TMPDIR:-/tmp}/fetch-web-app.err"); then
  if grep -q "HTTP 404" "${TMPDIR:-/tmp}/fetch-web-app.err"; then
    echo "fetch-web-app: no published release; deploying without the web app" >&2
    exit 0
  fi
  cat "${TMPDIR:-/tmp}/fetch-web-app.err" >&2
  exit 1
fi

tag=$(head -n 1 <<<"$latest")
asset="tiddly-web_${tag#v}.tar.gz"
if ! tail -n +2 <<<"$latest" | grep -qxF "$asset"; then
  echo "fetch-web-app: release ${tag} has no web app (${asset}); deploying without it" >&2
  exit 0
fi
download=$(mktemp -d)
trap 'rm -rf "$download"' EXIT
gh release download "$tag" --repo "$repo" --pattern "$asset" --dir "$download"

mkdir -p "$out"
tar -xzf "$download/$asset" -C "$out"
echo "$tag"
