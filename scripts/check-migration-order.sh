#!/usr/bin/env bash
# Fails when a migration added on this branch sorts at or before the newest
# migration on the base ref. `supabase db push` refuses such a migration once
# the base's migrations are applied, so catch it before merge and renumber.
# Usage: scripts/check-migration-order.sh <base-ref>
set -euo pipefail
base="${1:?usage: $0 <base-ref>}"
dir=supabase/migrations

# Two files with one version: supabase records only the first as applied
# and never runs the second.
dupes=$(ls "$dir" | sed -n 's/^\([0-9]\{1,\}\)_.*\.sql$/\1/p' | sort | uniq -d)
if [ -n "$dupes" ]; then
  for v in $dupes; do
    echo "::error::migration version $v is used by more than one file in $dir. Renumber one."
  done
  exit 1
fi

latest=$(git ls-tree --name-only "$base" "$dir/" | xargs -rn1 basename | sort | tail -1)
[ -z "$latest" ] && exit 0

status=0
while read -r f; do
  name=$(basename "$f")
  if [[ ! "$name" > "$latest" ]] || [[ "${name%%_*}" == "${latest%%_*}" ]]; then
    echo "::error file=$f::$name must sort after $latest, the newest migration on $base. Renumber it."
    status=1
  fi
done < <(git diff --name-only --diff-filter=A "$(git merge-base "$base" HEAD)" HEAD -- "$dir/")
exit $status
