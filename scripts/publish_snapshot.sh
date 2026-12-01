#!/usr/bin/env bash
set -euo pipefail
message="${1:?commit message required}"
base="${2:?snapshot base required}"
snapshot=$(mktemp)
trap 'rm -f "$snapshot"' EXIT
cp data.json "$snapshot"
python3 -m json.tool "$snapshot" >/dev/null
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
for attempt in 1 2 3 4 5; do
  git fetch origin main
  remote=$(git rev-parse origin/main)
  # Never replace a snapshot changed by another writer since this import began.
  if ! git diff --quiet "$base" "$remote" -- data.json; then
    echo "::error::Remote achievement data changed during import. Recovery artifact retained; run a fresh sync."
    exit 1
  fi
  # Build a commit on the latest remote tip, without rebasing or force-pushing.
  git reset --hard "$remote"
  cp "$snapshot" data.json
  git add data.json
  if git diff --cached --quiet; then exit 0; fi
  git commit -m "$message"
  if git push origin HEAD:refs/heads/main; then exit 0; fi
  sleep "$((attempt * 3))"
done
echo "::error::Unable to publish snapshot after five attempts."
exit 1
