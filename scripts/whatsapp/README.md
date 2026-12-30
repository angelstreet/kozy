# Kozy WhatsApp sender

Sends Kozy's messages to cleaners from each owner's own WhatsApp, linked with a QR code. Free, no Meta account.

It is an unofficial connection ([Baileys](https://github.com/WhiskeySockets/Baileys)): WhatsApp can end the link at
any time, and could restrict a number. When that happens Kozy shows it and tells the owner (notification on
their devices, email), and messages wait until the QR code is scanned again. Each cleaner then gets only the latest one:
a new planning replaces those still waiting and covers a waiting reminder, and a reminder whose day has passed is dropped.

It needs a machine that is always on (Kozy itself may be serverless) and Node 22. It calls Kozy; nothing calls it.

## Install

```bash
cp -r scripts/whatsapp ~/kozy-whatsapp && cd ~/kozy-whatsapp && npm install --omit=dev
```

`~/.config/kozy-whatsapp.env`, readable by you only (`chmod 600`):

| | |
|---|---|
| `KOZY_URL` | Address of the app, with no path |
| `KOZY_MESSAGING_CRON_SECRET` | Same value as `MESSAGING_CRON_SECRET` in the API |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Optional: used when an alert reached the owner in no other way |
| `KOZY_WHATSAPP_MAX` | Optional: most links at once (5) |

Then copy `kozy-whatsapp.service` to `~/.config/systemd/user/` and run `systemctl --user enable --now kozy-whatsapp`
(and `loginctl enable-linger` so it starts with the machine). In Kozy: More, "Link with a QR code".

The link's keys are in `~/.local/share/kozy-whatsapp`. They give access to the owner's WhatsApp: never copy or share them.
Run one sender per Kozy, never two.
