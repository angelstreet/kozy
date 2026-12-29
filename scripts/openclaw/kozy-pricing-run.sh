#!/bin/sh
# Kozy prices, test mode: store today's comparison (Kozy / Smoobu / PriceLabs / market) for every home.
# Reads only: nothing is sent to Smoobu or PriceLabs. Each call stores up to two homes and says where to go on.
# Runs on openclaw (copy to ~/.openclaw/bin/), a few times a day: homes already stored today are skipped.
. "$HOME/.openclaw/secrets/kozy.env"
log="$HOME/.openclaw/logs/kozy-pricing.log"
after=""
i=0
while [ "$i" -lt 20 ]; do
  i=$((i + 1))
  out=$(curl -s -m 120 -X POST -H "Authorization: Bearer $KOZY_MESSAGING_CRON_SECRET" "$KOZY_URL/api/pricing/run$after")
  echo "$(date -Is) $out" >> "$log"
  next=$(printf '%s' "$out" | sed -n 's/.*"next":\([0-9][0-9]*\).*/\1/p')
  [ -n "$next" ] || break
  after="?after=$next"
done
