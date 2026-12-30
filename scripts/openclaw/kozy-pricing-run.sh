#!/bin/sh
# Kozy prices, for every home:
#  1. store today's comparison (Kozy / Smoobu / PriceLabs / market). Reads only.
#  2. the homes whose owner switched sending on: list what would go out (test) or send it to Smoobu (live).
# One home per call, so a slow one never holds up the others.
# Runs on openclaw (copy to ~/.openclaw/bin/), a few times a day: a home already done today is not asked again.
# A price run that fails, or that holds prices back for the owner, is told by Telegram: once a day per problem.
. "$HOME/.openclaw/secrets/kozy.env"
log="$HOME/.openclaw/logs/kozy-pricing.log"
told="$HOME/.openclaw/state/kozy-pricing-alerts"
call() { curl -s -m 75 -X POST -H "Authorization: Bearer $KOZY_MESSAGING_CRON_SECRET" "$KOZY_URL/api/pricing/$1"; }
note() { echo "$(date -Is) $1" >> "$log"; }
pending() { printf '%s' "$1" | sed -n 's/.*"pending":\[\([0-9,]*\)\].*/\1/p' | tr ',' ' '; }
alert() { # problem, text
  mark="$(date +%F) $1"
  grep -qxF "$mark" "$told" 2>/dev/null && return
  chat=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["allowFrom"][0])' "$HOME/.openclaw/credentials/telegram-default-allowFrom.json")
  if (
    set -a; . "$HOME/.openclaw/secrets/openclaw-runtime.env"; set +a
    PATH="$HOME/.nvm/versions/node/v22.22.0/bin:$PATH"
    timeout 90 openclaw message send --channel telegram --target "$chat" -m "Kozy prices: $2"
  ) >/dev/null 2>&1; then mkdir -p "${told%/*}"; echo "$mark" >> "$told"; note "alert sent: $1"; else note "alert NOT sent: $1"; fi
}

list=$(call run); note "$list"
for id in $(pending "$list"); do note "$(call "run?property=$id")"; done

list=$(call push); note "push $list"
case "$list" in
  *'"pending":'*) ;;
  *) alert down "Kozy did not answer, so no price was sent. It tries again at the next run." ;;
esac
for id in $(pending "$list"); do
  answer=$(call "push?property=$id"); note "push $answer"
  case "$answer" in
    *'"status":"ok"'*) ;;
    *) alert "failed $id" "the price run of home $id failed. Open Kozy, More, Prices to see why. It tries again at the next run." ;;
  esac
  case "$answer" in
    *'"mode":"live"'*)
      held=$(printf '%s' "$answer" | sed -n 's/.*"held":\([1-9][0-9]*\).*/\1/p')
      [ -n "$held" ] && alert "held $id" "$held prices of home $id wait for your OK. Open Kozy, More, Prices." ;;
  esac
done
exit 0
