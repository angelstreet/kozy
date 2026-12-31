# Android app

`https://kozy-steel.vercel.app/kozy.apk` is a small signed shell (a Trusted Web Activity) that opens the live site full screen, without
the browser's bars. It needs Chrome, or another browser that supports these apps. Installing Kozy from Chrome's menu gives the same result.

- **Every merge reaches the phone without a new APK.** Rebuild it only for a new logo, name, colour or address.
- **No browser bar** depends on two files: `frontend/public/.well-known/assetlinks.json` holds the fingerprint of the signing key, and the
  manifest's `scope` (`frontend/vite.config.ts`) covers every page.
- The package is `io.angelstreet.kozy`. A copy of Kozy on another address needs its own APK, key and `assetlinks.json`.

## Rebuild

The key, its password and `twa-manifest.json` are in `~/.kozy-apk` on codebox, never in the repository. **Back it up**: with another key,
installed apps cannot be updated and must be installed again.

Raise `appVersionCode` and `appVersionName` in `~/.kozy-apk/twa-manifest.json`, then:

```bash
mkdir /tmp/kozy-twa && cp ~/.kozy-apk/twa-manifest.json /tmp/kozy-twa/ && cd /tmp/kozy-twa
export BUBBLEWRAP_KEYSTORE_PASSWORD=$(cat ~/.kozy-apk/password) BUBBLEWRAP_KEY_PASSWORD=$(cat ~/.kozy-apk/password)
npx @bubblewrap/cli update --skipVersionUpgrade --manifest=./twa-manifest.json
npx @bubblewrap/cli build --skipPwaValidation
```

Copy `app-release-signed.apk` to `frontend/public/kozy.apk`.
