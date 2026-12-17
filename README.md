# SyncWave by TechSomadhan

A browser-first, peer-to-peer synchronized listening and watching room. The project is designed for GitHub Pages and a Capacitor Android wrapper.

- **Developer:** Rakib (Tech With Rakib)
- **Brand:** TechSomadhan
- **License:** MIT
- **Stack:** Plain HTML/CSS/JavaScript, PeerJS/WebRTC, YouTube IFrame Player API, GitHub Pages, Capacitor.
- **No app account, analytics, application database, or media hosting server.** PeerJS public signalling is used only to discover peers and negotiate connections; WebRTC media/data should flow peer-to-peer whenever network topology permits.

## Deploy

The repository is published from the `main` branch root using GitHub Pages. The Actions workflow generates all icons from the root `icon.png`, then builds and signs the Android APK.

## TURN fallback setup

Direct WebRTC/STUN is attempted first. TURN is added as a relay fallback when a direct route cannot be established.

1. Create a free Metered account at https://dashboard.metered.ca/.
2. Create an application/project and note its subdomain (the part before `.metered.live`).
3. In the dashboard, find the Open Relay TURN API key. The Open Relay documentation currently advertises **20 GB TURN relay traffic per month** for the free Open Relay offer: https://www.metered.ca/tools/openrelay/.
4. In SyncWave, press **TURN** and enter the app subdomain and API key. The credentials are held in the current browser tab's session storage only; they are not committed to the repository.
5. The app requests ICE server credentials from Metered and appends TURN after STUN. If the request fails, the app falls back to STUN-only connectivity.

Metered's general managed TURN pricing page separately lists a 500 MB free trial for its managed TURN plan; do not confuse that with the Open Relay page's stated 20 GB/month offer. Free relay quota is shared and can be exhausted. Large file transfers and multi-recipient live media can consume it quickly.

## YouTube Data API key

YouTube links can be played through the official visible IFrame player without a Data API key. Search requires YouTube Data API v3.

1. Open https://console.cloud.google.com/ and create/select a project.
2. Enable **YouTube Data API v3** in APIs & Services → Library.
3. Create an API key in APIs & Services → Credentials.
4. Restrict the key to **Websites (HTTP referrers)** and add:
   - `https://techsomadhan-bd.github.io/SyncWave-Party/*`
5. Under API restrictions, restrict it to **YouTube Data API v3** only.
6. Use the key when pressing Search. The current UI asks for the key at search time and does not save it.

Search errors such as quotaExceeded, dailyLimitExceeded, keyInvalid, or referrerNotAllowed are shown to the user. Check Google Cloud Console → APIs & Services → YouTube Data API v3 → Quotas for the current project limit. Avoid repeatedly retrying quota errors; wait for quota reset or request a quota increase through Google Cloud.

## Android release

GitHub Actions runs on push to `main` and manual dispatch. It:
- generates PWA and Android icon assets from `icon.png`;
- creates a Capacitor Android project that loads the GitHub Pages URL;
- signs a release APK using repository Actions secrets;
- sets Android `versionCode` to the workflow run number;
- publishes `v1.0.<run_number>` with the APK attached.

Required repository Actions secrets (never store their values in source):
- `KEYSTORE_BASE64`
- `KEYSTORE_PASSWORD`
- `KEY_ALIAS`
- `KEY_PASSWORD`

The keystore must be PKCS12. The release workflow intentionally fails if the base64 keystore secret is missing.

## Current engineering limitations

This repository is still under active implementation. A successful Pages deployment or APK build does not mean every product requirement is complete. PeerJS public signalling, mobile browser memory, NAT/firewall conditions, host uplink, TURN quota and Android WebView behavior all affect the real participant and media limits. The 2/5/10/20 member target must be load-tested on actual devices and networks before a supported limit is declared.


## Party backend (Cloudflare Workers + Durable Objects)

The optional serverless API is implemented in `cloudflare/worker.js`. It provides:
- Party metadata and a public-party directory (metadata only; no media uploads).
- Separate private-party join checks for Party Code, invite Link and QR token.
- Owner-controlled public/private visibility, per-method invite switches and join approval.
- Short-lived guest join sessions and basic activity/presence endpoints.
- Durable Object storage only; audio, video and shared files remain peer-to-peer.

The Worker is deployed separately from GitHub Pages. Before deployment, add these repository Actions secrets:
- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN` (Workers Scripts: Edit; account-scoped)

Then run **Actions → Deploy SyncWave Party API → Run workflow**. The workflow skips deployment until both secrets exist. Never commit or send the token in chat. After first deployment, note the assigned `workers.dev` URL; the frontend still needs to be connected to that deployed API before Party Directory and server-enforced join controls are live.

The current frontend Guest Profile is local to the device. It does not yet provide cross-device permanent accounts. The old PeerJS room flow remains in place while API integration is completed. Do not treat the Cloudflare backend as live until deployment and end-to-end tests pass.


## Cloudflare Party API

The Cloudflare Worker provides Party metadata and coordination only. Audio, video, and shared files remain peer-to-peer; media is not uploaded to Cloudflare or stored in GitHub.

- Health: `https://syncwave-party-api.tatechsomadhan-ai-hub.workers.dev/api/health`
- Public directory: `GET /api/parties`
- Create Party: `POST /api/parties` with `name`, `peerId`, and `visibility`
- Resolve Party Code: `GET /api/lookup?code=XXXXXXXX`
- Party preview/join/settings/presence/leave: `/api/parties/:partyId/{preview|join|settings|presence|leave}`

The frontend connects to this Worker automatically. Repository Actions secrets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` are used only for deployment; end users do not need Cloudflare credentials or API keys. Worker changes under `cloudflare/` deploy automatically from pushes to `main`.

Party presence expires after 90 seconds without a heartbeat. Public directory entries contain Party metadata and peer routing information only; private Parties are not listed.
