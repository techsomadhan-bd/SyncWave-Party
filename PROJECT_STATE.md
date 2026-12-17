# SyncWave — Project State

Last updated: 2026-12-18

## [NEW WORK — IN PROGRESS]
- [x] Confirmed repository admin/push access and reviewed current frontend, Android workflow and state.
- [x] Renamed primary user-facing Room wording to Party in the landing UI; hidden manual TURN setup from normal users.
- [x] Added automatic device-local Guest Profile with generated display name and editable name persistence.
- [x] Replaced mandatory YouTube Data API key prompt with external YouTube search; direct official YouTube player remains available.
- [x] Added Cloudflare Worker + Durable Object starter API for Party metadata, public directory, private invite-method enforcement, guest sessions and activity presence.
- [x] Added Wrangler configuration and a GitHub Actions deployment workflow that safely skips until Cloudflare secrets are configured.
- [x] Connected frontend Party creation, code lookup, private/public preview and join, invite links/QR tokens, owner settings, public directory refresh, and session presence to the Worker (initial integration; full browser E2E still pending).
- [ ] Move chat delivery and moderation to authoritative server coordination; current chat remains peer-host mediated. Presence heartbeat is integrated.
- [ ] Add audio/video member-level mute and camera controls; current live media flow is not yet a full group call system.
- [ ] Implement and test party activity indicator, account/profile photo and ranking only if they can be done without persistent media storage or unsafe client trust.
- [ ] Run Worker unit/integration tests, Android build, Pages smoke tests and multi-device tests.

## [BLOCKERS / OWNER ACTION]
- Cloudflare deployment secrets are now detected by GitHub Actions and deployment succeeded.
- Worker is deployed at `https://syncwave-party-api.tatechsomadhan-ai-hub.workers.dev`; `/api/health` was verified HTTP 200. Frontend integration is committed. Latest directory-freshness adjustment is awaiting its deployment run. Create/join E2E and real multi-device tests remain pending.
- Frontend guest profile is device-local only; no cross-device permanent account has been implemented.


## [COMPLETED]
- [x] Repository access verified; work committed directly to main.
- [x] Premium liquid-glass responsive interface with Dark/Light themes, design tokens, contrast, reduced-motion and low-memory mode.
- [x] Bangla/English interface switching.
- [x] PeerJS/WebRTC room create/join, member presence, state snapshots, chat, reactions and YouTube queue.
- [x] Official visible YouTube IFrame player, YouTube/YouTube Music video links, Data API search, quota/error handling.
- [x] STUN-first ICE configuration and optional Metered Open Relay TURN fallback; user API key is session-only and never committed.
- [x] Owner/Admin transfer and reclaim, per-member play/seek/queue/file-share/remove permissions, and host-side command validation.
- [x] Best-effort versioned host migration: pause, 20-second wait, successor order, new versioned peer ID, reconnect attempts, owner recovery-key hash, and new-room fallback preserving queue.
- [x] QR/link invite, room lock, join approval, unsaved chat/reactions, vote skip, sync delay, wake lock and network status.
- [x] Local audio/video live calls; peer file sharing uses 16 KiB chunks, up to 1 GB, receiver storage/memory checks, progress and host relay.
- [x] Local FFmpeg.wasm audio conversion flow, 500 MB ceiling with lower-memory device guard.
- [x] Privacy cleanup for in-memory room state, chat, queue, streams, file transfer state, session credentials and media cache; crash leftovers are cleared on next launch.
- [x] PWA manifest/service worker and generated favicon, 192/512 icons, Apple touch icon and Android source icon from root icon.png.
- [x] Capacitor Android wrapper, Android camera/microphone permissions, generated launcher/adaptive icons, Java 21 build and PKCS12 signing.
- [x] GitHub Actions builds on main pushes and manual dispatch; versionCode uses run number; publishes latest v1.0.<run_number> release with APK.
- [x] README documents Metered TURN and YouTube API setup.

## [IN-PROGRESS]
- [ ] Real-device testing and refinement. No Android phone/browser end-to-end tests have been run from this environment.

## [NEXT STEP]
Install the latest signed APK and test the checklist in the final project report. Start with two devices, then scale to 5, 10 and 20 members; record connection stability, host uplink, file transfer and migration results before declaring a real capacity limit.

## [CLOUDFLARE DEPLOYMENT — 2026-12-18]
- [x] Fixed Wrangler `compatibility_date` from `2026-12-18` to `2026-12-01` (Cloudflare rejected a future compatibility date).
- [x] GitHub Actions Deploy SyncWave Party API run #7 completed successfully; deployment secrets were present.
- [x] Worker deployed: `https://syncwave-party-api.tatechsomadhan-ai-hub.workers.dev`.
- [x] Durable Object bindings `PARTY_HUB` and `DIRECTORY` uploaded successfully.
- [x] Independently verified `/api/health`: HTTP 200, `{"ok":true,"service":"SyncWave Party API","version":1}`.
- [x] Integrated frontend create/join/code lookup/invite/QR/settings/public directory/presence flows; latest UI and Android build workflow #87 succeeded.
- [x] Latest Worker security/session-validation and Party Code visibility changes deployed successfully in Cloudflare Workflow run #18 (Worker Version `f63b084a-87ae-42bc-833e-f1cc00386faa`).
- [x] Upgraded `/api/health` to verify both Durable Object bindings; Cloudflare Workflow run #19 deployed successfully and live endpoint returned HTTP 200 with `directory:true` and `partyHub:true`.
- [x] Latest activity aggregation Worker deployment run #20 succeeded; health endpoint again verified HTTP 200 with both Durable Objects healthy.
- [ ] Run safe create/join/presence/leave E2E checks; prior browser-run attempt timed out without a known result. Read-only health and public-directory endpoints both return HTTP 200.
- [ ] Real-device multi-client verification; static source integration does not prove reliable peer connectivity.


## [FRONTEND + API INTEGRATION — 2026-12-18]
- [x] Frontend now creates Party metadata through Cloudflare before registering its PeerJS host ID.
- [x] Added Party Code lookup and invite URL/QR parsing; legacy `wave-xxxxxx` PeerJS room IDs remain accepted.
- [x] Added owner-only public/private and per-method Code/Link/QR join settings.
- [x] Added public Party directory display, 30-second auto-refresh and manual refresh.
- [x] Added guest and host presence heartbeat, session expiry, leave cleanup, and public directory member-count refresh.
- [x] Party activity is aggregated across active sessions (video > voice > music > muted) instead of being overwritten by whichever member pinged last.
- [x] Link and QR share actions now separately respect their own invite toggles; public-directory Join remains the public discovery path.
- [x] Worker private-party preview/join checks enforce disabled invite methods server-side.
- [x] Added a server-validated admission handshake: host rejects direct PeerJS connections without a live backend session, and invite revocation is checked again before peer admission.
- [x] Synced join-approval and party-lock settings with the backend while retaining host-side approval UI.
- [x] Fixed opened invite-fragment parsing and removed a stale TURN setup handler that referenced a deleted UI element; cross-checked all `$()` element references against `index.html` (no missing IDs).
- [x] Code lookup is denied when Code joining is disabled; Party Code is not returned in preview/join responses when disabled; public-session admission is revoked if a Party becomes private.
- [x] Preserved backend admission credentials through best-effort host migration and fixed an incoming PeerJS auth-handshake race.
- [x] Removed stale TURN setup handler; verified every `$()` DOM reference exists in `index.html`.
- [x] Updated Android CI to skip backend-only (`cloudflare/**`, `wrangler.toml`) and documentation-only changes.
- [x] Worker tracks host as a presence session; member count uses active session count.
- [x] README documents API routes and metadata-only storage/privacy model.
- [x] Worker deployment run #13 succeeded; Worker health endpoint returned HTTP 200.
- [x] Android/PWA workflow run #87 succeeded after frontend integration.
- [ ] Safe E2E test call timed out before returning; execution outcome is unknown, so no E2E pass is claimed.
- [ ] Browser-level invite click-through and multi-device media/session behavior remain unverified.
- [ ] Latest Android release workflow #99 is running after the final frontend/CI fixes; earlier runs #93–#98 were superseded/cancelled. Do not treat them as release builds until #99 completes.
- [ ] Latest Worker change shortens public directory freshness to 90 seconds; deployment pending.

## [VERIFIED]
- GitHub repository write access: VERIFIED.
- Latest GitHub Pages URL: HTTP 200; page title and app content verified.
- PWA manifest, service worker, favicon.png, icon-192.png, icon-512.png and apple-touch-icon.png: HTTP 200.
- Latest GitHub Actions run #62: SUCCESS. JavaScript syntax validation, icon generation, Capacitor add/sync, Android media permissions, launcher icons, PKCS12 signing, APK build and Release publishing all passed.
- Latest signed release: v1.0.62 — SyncWave-v1.0.62.apk (4,213,718 bytes).
- APK SHA-256: 46fbe0a2aba61d82d9da7a3774a699922c1eb22997892540a3e5c8bf6025389c.
- Android release workflow: VERIFIED SUCCESS.
- TURN integration: code path implemented; live Metered account credentials and NAT traversal not tested. Each client needs its own Metered app/API credentials in this no-backend architecture.
- YouTube link player: code implemented; Data API search requires the user to create a referrer-restricted API key.
- Host migration: code implemented but not validated across multiple real devices or network partitions; it is best-effort client-side election, not a server-backed consensus guarantee.
- 1 GB transfer and 500 MB FFmpeg ceilings: configured in code, not load-tested on phones.
- Real participant capacity (2/5/10/20): NOT TESTED. Do not claim 20 as a verified limit.


## Release policy (2026-12-18)
- Production/Fast Release is blocked until real-device testing is completed and explicitly confirmed successful by the project owner.
- Android workflow #106 builds a TEST-only prerelease named `SyncWave TEST v1.0.106`.
- After the new test prerelease is successfully created, the workflow deletes all older GitHub Releases and their release tags, retaining only the latest test APK.
- Future automatic Android builds remain TEST prereleases and replace the previous test release. Do not publish stable releases until device-test approval.
- Current test APK before #106 completes: `v1.0.105` (signed build; previous normal release). Do not consider it a production release.
- Real-device test checklist: install/upgrade, first launch, create Party, join by code/link/QR, private/public restrictions, invite toggles, chat/reactions, audio/video permissions and media calls, synchronized playback, background/resume, network loss/reconnect, and 10–20 participant limits.
