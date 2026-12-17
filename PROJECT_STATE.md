# SyncWave — Project State

Last updated: 2026-12-18

## [COMPLETED]
- [x] Repository admin/write access confirmed; main branch.
- [x] Premium responsive liquid-glass UI with Dark/Light styling and reduced-motion support.
- [x] PWA manifest, service-worker shell, and icon generation from root icon.png.
- [x] Capacitor configuration and automated signed Android release workflow.
- [x] PeerJS room creation/join, basic presence, snapshots, chat and YouTube queue scaffolding.
- [x] Official YouTube IFrame Player API playback and YouTube Data API search UI.
- [x] Optional Metered Open Relay TURN credentials: per-browser tab session, STUN first then TURN fallback.
- [x] Room UI controls added for lock, join approval, role management, QR invite, vote skip, sync delay, keep-awake, live media, file share and audio conversion.
- [x] Peer media calls, chunked file transfer scaffold (16 KiB chunks, 1 GB upper bound), and FFmpeg.wasm local audio conversion scaffold (500 MB upper bound).
- [x] Local cleanup scaffold clears in-memory queue/chat/member/file state, media streams, wake lock and session TURN credentials on leave/page close.
- [x] README documents TURN signup, YouTube API key restrictions and Android signing secrets.
- [x] PWA icon generation workflow now rebases generated asset commits to avoid concurrent push rejection.
- [x] Workflow removed npm cache requirement without lockfile; JavaScript syntax check added.
- [x] PKCS12 signing configuration is applied in the generated Android Gradle project.

## [IN-PROGRESS]
- [ ] Verify all recent JavaScript additions with Node syntax check and runtime tests.
- [ ] Fix Android build: first Gradle run reached signed build stage but failed because runner default Java was too new (class file major 69); workflow now pins Java 21.
- [ ] Complete and verify host migration, successor election and owner reclaim.
- [ ] Complete member-level command authorization, join approval UX and queue/player sync edge cases.
- [ ] Improve file receive storage handling and test large transfers; verify live media on mobile.
- [ ] Verify ffmpeg.wasm runtime, device memory limits and audio-only conversion.
- [ ] Verify privacy cleanup after refresh/crash and full PWA behavior.
- [ ] Verify Pages deployment and signed APK GitHub Release.
- [ ] Real 2/5/10/20 participant load tests.

## [NEXT STEP]
Wait for the Java 21 workflow run, inspect Node syntax and Gradle logs, then fix the next actual build failure. Continue implementing host migration and device-level behavior after the build is stable.

## [VERIFIED]
- GitHub write access: VERIFIED.
- Icon generation: VERIFIED in Actions; all five generated assets were committed successfully by the workflow.
- Capacitor add/sync and PKCS12 configuration: VERIFIED in Actions.
- Previous Android build: FAILED only at Gradle due to Java class-file version mismatch; Java 21 fix committed.
- Latest APK build and Release: PENDING / NOT VERIFIED.
- GitHub Pages current deployment: PENDING.
- Metered Open Relay documentation: 20 GB/month free TURN usage stated; quota and account availability depend on provider account.
- Real 20-member capacity: NOT TESTED.
