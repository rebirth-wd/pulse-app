#!/usr/bin/env bash
# Renames a Cloudflare Worker in place: scripts/rename-worker.sh <old-name> <new-name>   (D60)
# The Worker keeps its secrets, bindings, cron trigger and queue consumer; only its name and its workers.dev
# address change. Run before `wrangler deploy` when the name in wrangler.jsonc changes: without it wrangler would
# create a second, empty Worker and leave the old one running.
# Does nothing when the new name already exists or the old one is gone, so it is safe on every deploy.
# Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID. Prints "renamed=true|false" to $GITHUB_OUTPUT when set.
set -euo pipefail
old="$1"; new="$2"
api="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/workers"
body="$(mktemp)"
call() { curl -sS -o "$body" -w '%{http_code}' -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "$@"; }
out() { [ -z "${GITHUB_OUTPUT:-}" ] || echo "renamed=$1" >> "$GITHUB_OUTPUT"; }

code="$(call "$api/$new")"
if [ "$code" = "200" ]; then echo "Worker $new already exists: nothing to rename"; out false; exit 0; fi
if [ "$code" != "404" ]; then cat "$body"; echo; echo "::error::Could not look up Worker $new (HTTP $code). Check CLOUDFLARE_API_TOKEN."; exit 1; fi

code="$(call "$api/$old")"
if [ "$code" = "404" ]; then echo "No Worker named $old: the deploy will create $new"; out false; exit 0; fi
if [ "$code" != "200" ]; then cat "$body"; echo; echo "::error::Could not look up Worker $old (HTTP $code)."; exit 1; fi

code="$(call -X PATCH -H "Content-Type: application/json" -d "{\"name\":\"$new\"}" "$api/$old")"
if [ "$code" != "200" ]; then cat "$body"; echo; echo "::error::Cloudflare refused to rename Worker $old to $new (HTTP $code). Nothing was changed."; exit 1; fi
echo "Renamed Worker $old to $new"; out true
