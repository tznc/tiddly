#!/usr/bin/env bash
# Prints "true" if any file changed between BASE and HEAD matches the given
# git pathspecs, else "false". Lets a workflow skip a job instead of the whole
# workflow, so a required check still reports (as skipped) in the merge queue.
# Usage: changed.sh BASE HEAD PATHSPEC...
# On a pull_request event, a merge commit HEAD (GitHub's merge of the PR into
# the target branch) is compared with its first parent, not BASE: the event's
# base sha can be stale, and then the diff also holds the target's own changes.
# Needs full history (fetch-depth: 0). Prints "true" if git cannot diff.
set -euo pipefail
base="${1:?base sha required}"
head="${2:?head sha required}"
shift 2
if [[ "${GITHUB_EVENT_NAME:-}" == pull_request ]] && git rev-parse -q --verify "$head^2" >/dev/null; then
  base="$head^1"
fi
if git diff --quiet "$base" "$head" -- "$@"; then
  echo false
else
  echo true
fi
