# SyncWave-Party — Project State
**By:** TechSomadhan
**Release:** v1.0.0 (modular orchestrator)
**Updated:** 2026-12-18
**Dev environment:** Termux (scripts delivered via cat heredoc)

## Architecture
| File | Role |
|------|------|
| `index.html` | App shell, tabs, modal mount points |
| `styles.css` | Global styles |
| `js/api.js` | `window.SyncAPI` - room/data layer |
| `js/player.js` | `window.SyncPlayer` - media playback + sync transport |
| `js/webrtc.js` | `window.SyncRTC` - PeerJS mesh, calls, chat, reactions, P2P file transfer, Owner/Admin roles |
| `js/app.js` | Orchestrator - wires the three namespaces to the UI |
| `sw.js` | Service Worker - precaches shell for instant load |

Script load order (all `defer`): js/api.js, js/player.js, js/webrtc.js, js/app.js
(plus optional PeerJS and a QR lib such as qrcode-generator before js/app.js)

## js/app.js modules
- I18N: English/Bangla dictionary, data-i18n / data-i18n-placeholder / data-i18n-title / data-i18n-aria; saved in localStorage (sw:lang)
- UI: toasts + promise-based custom modals (alert, confirm, prompt, modal)
- Nav: bottom tabs, [data-tab] buttons <-> [data-panel] panels, hash routing
- Wake: Screen WakeLock, auto-acquired in a room, re-acquired on visibility return
- QR: uses qrcode-generator / qrcodejs if loaded, else online fallback image
- App: room lifecycle, share link (?room=CODE deep link), player controls, chat, reactions, file send, mic/cam, peer list
- SW registration: update prompt, offline-ready toast

## HTML hooks expected by app.js
- Buttons via data-action: create-room, join-room, leave-room, copy-link, share, show-qr, load-media, toggle-play, toggle-mic, toggle-cam, react (+data-emoji), lang-toggle, pick-file, pick-local, send-chat, wakelock
- Fields: #userName, #roomCode, #mediaUrl, #chatInput, #chatForm, #fileInput, #localFile, #peerList
- Labels: [data-room-code], [data-lang-label], [data-show-in-room], [data-show-out-room]
- Namespace methods are resolved with fallbacks (createRoom|newRoom, sendChat|sendMessage, etc). Adjust names in app.js invoke(...) calls if a module differs.

## Service Worker (sw.js)
- Caches: syncwave-shell-v1.0.0 (shell) + syncwave-runtime-v1.0.0 (CDN libs)
- Precache: index.html, styles.css, js/app.js, js/api.js, js/player.js, js/webrtc.js, manifest.json, favicon.ico
- Strategy: navigation = cache-first + background refresh; same-origin assets = cache-first + revalidate; CDN js/css = stale-while-revalidate; signalling/media/range requests bypass
- Release step: bump CACHE_VERSION in sw.js every deploy; add any new js/*.js module to SHELL_ASSETS

## Build / APK
- .github/workflows/build-apk.yml unchanged; no new build tooling, file paths unchanged
- Old monolithic root app.js retired (moved to .app.monolith.bak; script tags removed from index.html). Delete the .bak once verified
- SW registers only on http(s); skipped under file:// WebView loaders

## Status
- [x] Modular orchestrator js/app.js
- [x] SW v1.0.0 precaching all modules
- [x] Bangla/English toggle, WakeLock, QR, custom modals, bottom nav
- [ ] Verify index.html script order + data-* hooks on device
- [ ] Confirm build-apk.yml run is green after push
- [ ] Bundle a local QR library for fully offline QR

## Release checklist
1. Bump CACHE_VERSION in sw.js
2. git add -A && git commit -m "release: vX.Y.Z" && git push
3. Confirm GitHub Actions build-apk passes
4. Install APK, test: create/join, QR, tabs, language toggle, offline relaunch
