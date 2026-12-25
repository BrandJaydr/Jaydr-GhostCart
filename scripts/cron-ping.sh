#!/usr/bin/env bash
# Ask GhostCart to do its scheduled work: send waiting notifications and sync the
# eBay accounts that are due. For hosts with cron but no worker process.
#
# Put the settings in a file OUTSIDE the web folder and keep it private (chmod 600):
#   APP_URL=https://your-app.example.com
#   CRON_SECRET=the same value the app has
# Then run this from cron every 15 minutes:
#   */15 * * * * /bin/bash /home/you/cron-ping.sh
# The file defaults to ~/.ghostcart-cron; pass another path as the first argument.
set -euo pipefail

file="${1:-$HOME/.ghostcart-cron}"
[ -r "$file" ] || { echo "cron-ping: can't read $file" >&2; exit 1; }

# Read the two values as plain text; the file is never run as a script.
setting() { sed -n "s/^$1=//p" "$file" | tail -n 1 | tr -d "\r\"'"; }
url="$(setting APP_URL)"
secret="$(setting CRON_SECRET)"
[ -n "$url" ] && [ -n "$secret" ] || { echo "cron-ping: APP_URL and CRON_SECRET must both be set in $file" >&2; exit 1; }

# The token goes in on stdin, so it never shows in the process list.
status="$(printf 'header = "Authorization: Bearer %s"\n' "$secret" |
  curl --config - --silent --show-error --max-time 55 --request POST \
    --output /dev/null --write-out '%{http_code}' "${url%/}/api/cron/tick")" || true
echo "cron-ping: HTTP ${status:-000}"
[ "$status" = 200 ]
