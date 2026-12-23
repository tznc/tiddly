#!/usr/bin/env bash
# Prints "true" if any file changed between BASE and HEAD matches the given
# git pathspecs, else "false". Lets a workflow skip a job instead of the whole
# workflow, so a required check still reports (as skipped) in the merge queue.
# Usage: changed.sh BASE HEAD PATHSPEC...
set -euo pipefail
base="${1:?base sha required}"
head="${2:?head sha required}"
shift 2
if git diff --quiet "$base" "$head" -- "$@"; then
  echo false
else
  echo true
fi
