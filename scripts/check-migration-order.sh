#!/usr/bin/env bash
# Fails when two migrations share a version, or when a migration added on this branch
# sorts at or before the newest migration on any base ref. `supabase db push` keys
# migrations by version and refuses one older than the last applied, so catch both
# before merge and renumber. Give a stacked PR both its parent branch and main.
# Usage: scripts/check-migration-order.sh <base-ref> [<base-ref>...]
set -euo pipefail
[ $# -ge 1 ] || { echo "usage: $0 <base-ref> [<base-ref>...]" >&2; exit 2; }
dir=supabase/migrations
status=0

# Versions must be unique across the whole folder, whatever the base.
while read -r version; do
  [ -z "$version" ] && continue
  files=$(ls "$dir" | grep "^${version}_" | paste -sd, - | sed 's/,/, /g')
  echo "::error::Migration version $version is used by $files. Renumber all but one."
  status=1
done < <(ls "$dir" 2>/dev/null | grep -E '^[0-9]+_' | cut -d_ -f1 | sort | uniq -d)

for base in "$@"; do
  latest=$(git ls-tree --name-only "$base" "$dir/" | xargs -rn1 basename | sort | tail -1)
  [ -z "$latest" ] && continue
  while read -r f; do
    [ -z "$f" ] && continue
    name=$(basename "$f")
    if [[ ! "$name" > "$latest" ]] || [[ "${name%%_*}" == "${latest%%_*}" ]]; then
      echo "::error file=$f::$name must sort after $latest, the newest migration on $base. Renumber it."
      status=1
    fi
  done < <(git diff --name-only --diff-filter=A "$(git merge-base "$base" HEAD)" HEAD -- "$dir/")
done
exit $status
