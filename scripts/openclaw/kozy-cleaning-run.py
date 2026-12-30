#!/usr/bin/env python3
"""Kozy cleaners: one scheduler tick (cleaning tasks, messages for cleaners).

Runs on openclaw every 10 minutes (cron): POST /api/cleaning/cron/run rebuilds cleaning tasks from Smoobu and
queues messages. The kozy-whatsapp service (scripts/whatsapp/) sends them and reports a lost WhatsApp link.
A failing run, or that service being stopped, sends the owner a Telegram alert, at most one every 6 hours per
problem (state in ~/.openclaw/state/kozy-cleaning-alerts.json).

Secrets: ~/.openclaw/secrets/kozy.env (KOZY_URL, KOZY_MESSAGING_CRON_SECRET) and openclaw-runtime.env.
"""
import json
import os
import subprocess
import urllib.request
from datetime import datetime

HOME = os.path.expanduser('~')
SECRETS = f'{HOME}/.openclaw/secrets'
OPENCLAW = f'{HOME}/.nvm/versions/node/v22.22.0/bin/openclaw'
ALERT_STATE = f'{HOME}/.openclaw/state/kozy-cleaning-alerts.json'
ALERT_EVERY = 6 * 3600
TELEGRAM_OWNER = f'{HOME}/.openclaw/credentials/telegram-default-allowFrom.json'


def load_env(path):
    out = {}
    with open(path) as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith('#') and '=' in line:
                k, v = line.split('=', 1)
                out[k.removeprefix('export ').strip()] = v.strip().strip('"').strip("'")
    return out


def log(msg):
    print(f'{datetime.now().isoformat(timespec="seconds")} {msg}', flush=True)


def openclaw_env():
    return {**os.environ, **load_env(f'{SECRETS}/openclaw-runtime.env'),
            'PATH': f'{os.path.dirname(OPENCLAW)}:{os.environ.get("PATH", "")}'}


def alert(problem, text):
    """Telegram to the owner, once per problem every ALERT_EVERY seconds."""
    try:
        state = json.load(open(ALERT_STATE))
    except (OSError, ValueError):
        state = {}
    now = datetime.now().timestamp()
    if now - state.get(problem, 0) < ALERT_EVERY:
        return
    try:
        chat = str(json.load(open(TELEGRAM_OWNER))['allowFrom'][0])
        p = subprocess.run([OPENCLAW, 'message', 'send', '--channel', 'telegram', '--target', chat, '-m', f'Kozy ménage : {text}'],
                           env=openclaw_env(), capture_output=True, text=True, timeout=90)
        log(f'alert {problem}: {"sent" if p.returncode == 0 else (p.stderr or p.stdout)[-200:]}')
    except Exception as e:  # an alert must never break the run
        log(f'alert {problem} failed: {e}')
        return
    state[problem] = now
    os.makedirs(os.path.dirname(ALERT_STATE), exist_ok=True)
    json.dump(state, open(ALERT_STATE, 'w'))


def sender_running():
    env = {**os.environ, 'XDG_RUNTIME_DIR': f'/run/user/{os.getuid()}'}  # cron does not set it
    return subprocess.run(['systemctl', '--user', 'is-active', '--quiet', 'kozy-whatsapp'], env=env, timeout=30).returncode == 0


def main():
    try:
        run_once()
    except Exception as e:
        log(f'run failed: {e}')
        alert('run', f'le planning des agents ne se met plus à jour ({e}).')
        raise


def run_once():
    kozy = load_env(f'{SECRETS}/kozy.env')
    base, secret = kozy['KOZY_URL'].rstrip('/'), kozy['KOZY_MESSAGING_CRON_SECRET']

    def call(method, path, body=None):
        req = urllib.request.Request(
            f'{base}{path}', method=method, data=json.dumps(body).encode() if body is not None else None,
            headers={'Authorization': f'Bearer {secret}', 'Content-Type': 'application/json'})
        with urllib.request.urlopen(req, timeout=90) as r:
            return json.loads(r.read() or b'{}')

    run = call('POST', '/api/cleaning/cron/run')
    for r in run.get('results', []):
        log(f"run mode={r.get('mode')} messages={r.get('messages')} error={r.get('error')} properties={json.dumps(r.get('properties'))}")
    bookings = run.get('bookings') or []
    for b in [bookings] if isinstance(bookings, dict) else bookings:
        if b.get('error'):
            log(f"booking sync failed: {b['error']}")
    if not sender_running():
        log('kozy-whatsapp service is not running')
        alert('sender', 'le service WhatsApp de Kozy est arrêté, les messages attendent.')


if __name__ == '__main__':
    main()
