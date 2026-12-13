#!/usr/bin/env bash
# Writes the upload keystore and the keystore.properties file that the
# release build type in src-tauri/gen/android/app/build.gradle.kts signs
# with. Reads them from the environment:
#
#   ANDROID_KEYSTORE_BASE64  ANDROID_KEYSTORE_PASSWORD  ANDROID_KEY_ALIAS
#
# The key password is the keystore password (PKCS12 keystores have one).
# Both files are git-ignored.
set -euo pipefail

: "${ANDROID_KEYSTORE_BASE64:?}" "${ANDROID_KEYSTORE_PASSWORD:?}" "${ANDROID_KEY_ALIAS:?}"

ANDROID=$(cd "$(dirname "$0")/../../src-tauri/gen/android" && pwd)

umask 077
printf '%s' "$ANDROID_KEYSTORE_BASE64" | base64 --decode > "$ANDROID/upload.jks"
cat > "$ANDROID/keystore.properties" <<EOF
storeFile=$ANDROID/upload.jks
storePassword=$ANDROID_KEYSTORE_PASSWORD
keyAlias=$ANDROID_KEY_ALIAS
keyPassword=$ANDROID_KEYSTORE_PASSWORD
EOF
echo "wrote the upload keystore to $ANDROID"
