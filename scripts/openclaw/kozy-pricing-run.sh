#!/bin/sh
# Kozy prices, test mode: store today's comparison (Kozy / Smoobu / PriceLabs / market) for every home.
# Reads only: nothing is sent to Smoobu or PriceLabs. One home per call, so a slow one never holds up the others.
# Runs on openclaw (copy to ~/.openclaw/bin/), a few times a day: a home already complete today is not asked again.
. "$HOME/.openclaw/secrets/kozy.env"
log="$HOME/.openclaw/logs/kozy-pricing.log"
run() { curl -s -m 75 -X POST -H "Authorization: Bearer $KOZY_MESSAGING_CRON_SECRET" "$KOZY_URL/api/pricing/run$1"; }
list=$(run "")
echo "$(date -Is) $list" >> "$log"
ids=$(printf '%s' "$list" | sed -n 's/.*"pending":\[\([0-9,]*\)\].*/\1/p' | tr ',' ' ')
for id in $ids; do
  echo "$(date -Is) $(run "?property=$id")" >> "$log"
done
