#!/usr/bin/env python3
"""Watches Kozy's daily prices and tells the owner by Telegram. Kozy sends them by itself (`crons` in vercel.json).

Runs on openclaw (copy to ~/.openclaw/bin/) an hour after each of Kozy's runs. Reads only: it never starts a run.
Each problem is told once a day.
"""
import datetime, json, os, subprocess, urllib.request
from pathlib import Path

HOME = Path.home() / ".openclaw"
LOG = HOME / "logs/kozy-pricing.log"
TOLD = HOME / "state/kozy-pricing-alerts"


def env(path):
    pairs = (line.strip().removeprefix("export ").split("=", 1) for line in path.read_text().splitlines() if "=" in line and not line.startswith("#"))
    return {k: v.strip().strip("\"'") for k, v in pairs}


def note(text):
    with LOG.open("a") as f:
        f.write(f"{datetime.datetime.now().astimezone().isoformat(timespec='seconds')} {text}\n")


def problems(status):
    """(mark, text) for each thing the owner should know."""
    for h in status["homes"]:
        i = h["property"]
        if h["status"] is None:
            yield f"missing {i}", f"no price run today for home {i}. Kozy tries again at its next run."
        elif h["status"] == "failed":
            yield f"failed {i}", f"the price run of home {i} failed. Open Kozy, More, Prices to see why. It tries again at its next run."
        if h["mode"] == "live" and h["held"]:
            yield f"held {i}", f"{h['held']} prices of home {i} wait for your OK. Open Kozy, More, Prices."


def tell(mark, text):
    line = f"{datetime.date.today()} {mark}"
    if TOLD.exists() and line in TOLD.read_text().splitlines():
        return
    chat = json.loads((HOME / "credentials/telegram-default-allowFrom.json").read_text())["allowFrom"][0]
    run_env = {**os.environ, **env(HOME / "secrets/openclaw-runtime.env")}
    run_env["PATH"] = f"{Path.home()}/.nvm/versions/node/v22.22.0/bin:" + run_env.get("PATH", "")
    try:
        ok = subprocess.run(["openclaw", "message", "send", "--channel", "telegram", "--target", str(chat), "-m", f"Kozy prices: {text}"],
                            env=run_env, timeout=90, capture_output=True).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        ok = False
    note(f"alert {'sent' if ok else 'NOT sent'}: {mark}")
    if ok:
        TOLD.parent.mkdir(parents=True, exist_ok=True)
        with TOLD.open("a") as f:
            f.write(line + "\n")


def main():
    kozy = env(HOME / "secrets/kozy.env")
    try:
        request = urllib.request.Request(kozy["KOZY_URL"] + "/api/pricing/status", headers={"Authorization": "Bearer " + kozy["KOZY_MESSAGING_CRON_SECRET"]})
        status = json.load(urllib.request.urlopen(request, timeout=60))
    except (OSError, ValueError) as e:
        note(f"check failed: {type(e).__name__}")
        return tell("down", "Kozy did not answer, so I cannot tell whether today's prices went out.")
    note("check " + json.dumps(status))
    for mark, text in problems(status):
        tell(mark, text)


if __name__ == "__main__":
    main()
