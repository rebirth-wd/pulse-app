#!/usr/bin/env bash
# Uptime check, run every 30 minutes by .github/workflows/uptime.yml. Fetches each live address; when one is down it
# opens a GitHub issue (GitHub emails the repo owner), and closes that issue when everything answers again.
# None of these addresses opens the database: /v1/health answers from the Worker alone, so this never wakes Neon.
# Each line: name|url|text the response must contain (empty = any 2xx response will do).
set -u
TARGETS="${UPTIME_TARGETS:-API|https://rebirth-pulse-api.alexharris0079.workers.dev/v1/health|\"ok\":true
Widget script|https://rebirth-pulse-api.alexharris0079.workers.dev/widget/v1/pulse.js|
Dashboard|https://rebirth-pulse-dashboard.alexharris0079.workers.dev/|<div id=\"root\"
Demo site|https://rebirth-dummy.alexharris0079.workers.dev/|</html>}"
# Add when the landing page has had its first deploy:
# Landing page|https://rebirth-pulse-site.alexharris0079.workers.dev/|</html>
TITLE="Site down: the uptime check failed"
TRIES="${UPTIME_TRIES:-3}"
WAIT="${UPTIME_WAIT:-20}"

down=""
while IFS='|' read -r name url want; do
  [ -n "$name" ] || continue
  ok=""
  for attempt in $(seq "$TRIES"); do
    body=$(curl -fsS --max-time 20 "$url" 2>/dev/null) && { [ -z "$want" ] || grep -qF -- "$want" <<<"$body"; } && { ok=1; break; }
    [ "$attempt" = "$TRIES" ] || sleep "$WAIT"
  done
  if [ -n "$ok" ]; then echo "up    $name"; else echo "DOWN  $name  $url"; down="$down- $name: $url"$'\n'; fi
done <<<"$TARGETS"

gh_() { if [ -n "${UPTIME_DRY_RUN:-}" ]; then echo "[dry run] gh $*"; else gh "$@"; fi; }
open=""
[ -n "${UPTIME_DRY_RUN:-}" ] || open=$(gh issue list --repo "$GITHUB_REPOSITORY" --state open --search "in:title $TITLE" --json number --jq '.[0].number // empty')

if [ -n "$down" ]; then
  body="These did not answer after $TRIES tries:"$'\n\n'"$down"$'\n'"What to do: docs/RUNBOOKS.md, \"Something is down\". Run: ${RUN_URL:-local}"
  if [ -z "$open" ]; then gh_ issue create --repo "${GITHUB_REPOSITORY:-}" --title "$TITLE" --body "$body"; else echo "issue #$open is already open"; fi
  exit 1
fi
[ -z "$open" ] || gh_ issue close "$open" --repo "$GITHUB_REPOSITORY" --comment "Everything is answering again."
echo "all up"
