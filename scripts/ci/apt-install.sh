#!/usr/bin/env bash
# Installs apt packages. A download that stalls is cut off and tried again, so a bad
# mirror cannot hold a job. A retry keeps the files that already arrived.
# Usage: apt-install.sh PACKAGE...
set -euo pipefail
limit="${APT_TIME_LIMIT:-120}"
download=(sudo timeout --kill-after=10 "$limit" apt-get -y -o Acquire::Retries=3 -o Acquire::http::Timeout=15)
for attempt in 1 2 3 4; do
  # The runner's own index can name versions that the mirror no longer has.
  if "${download[@]}" update && "${download[@]}" install --download-only "$@"; then
    sudo DEBIAN_FRONTEND=noninteractive apt-get -y install --no-download "$@"
    exit
  fi
  echo "::warning::apt download attempt $attempt failed or took over $limit s"
done
exit 1
