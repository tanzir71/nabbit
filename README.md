# Nabbit

Nabbit is a local-first Windows utility with a small island at the top of the
screen, a tray interface and sticky notes. Save videos after an explicit action,
keep searchable clipboard history, file and convert local files, and work with
notes locally or connect your own Tack server.

[Download Nabbit v2.0.0 for Windows](https://github.com/tanzir71/nabbit/releases/latest).
Choose x64 for Intel/AMD PCs or ARM64 for Windows on ARM. Setup EXE and MSI
installers are available, with SHA-256 checksums. The installers are unsigned,
so Windows may show a publisher warning. Automatic updates are not enabled in
this unsigned release; download future versions manually.

All M0–M12 implementation milestones are complete. See the
[website](https://tanzir71.github.io/nabbit/), [implementation log](PROGRESS.md)
and [v2 handoff](NABBIT_V2_HANDOFF.md) for features, evidence and platform limits.
The website uses automated app captures with fixture data; the obsolete v0.1
browser demo has been removed.

## Everyday use

- **Island and modes:** hover to peek, click or press Alt+Space to expand.
  Settings offers Island + tray, Tray only and Widgets modes, placement, size,
  visibility rules, appearance and remappable shortcuts. Ctrl+Shift+V opens the
  tray. Safe hidden tray WebViews are reclaimed after sixty seconds; unfinished
  forms remain available.
- **Nab:** copy or paste a supported link, drop it on the top edge, or use the
  website's Send to Nabbit bookmarklet. Review presets, Custom options, Trim,
  chapters or playlist selections before downloading. Ctrl+Alt+D explicitly
  downloads the current accepted clipboard link with its site's remembered
  preset. Metadata requests can occur when a link is staged; media downloads
  require a click or explicit hotkey action.
- **Notes and Links:** create local notes, checklists and bookmarks, search or
  filter them, and pop notes into persistent sticky windows. Ctrl+Alt+N opens
  quick capture; Ctrl+Alt+S offers context from the selected text. Both open a
  review before saving. Browser bookmark import reads selected bookmark sources,
  not browsing history, cookies or passwords.
- **Clipboard:** search local history, copy a row, or explicitly paste into the
  app that opened the island. Choose 30/60/90-day retention; pinned entries
  survive cleanup. Password-manager exclusions, protected clipboard formats and
  optional sensitive-text filters reduce accidental storage. Image clipboard
  capture is not available.
- **Files and Pins:** keep temporary file references on the Shelf, pin folders
  and files, and use a folder peek or Move to destination. Same-volume transfers
  move and cross-volume transfers copy; Shift forces move and Ctrl forces copy.
  Cloud-root move-out, network destinations and batches over 50 ask for extra
  confirmation. File history provides identity-checked Undo across restarts.
- **Local tools:** review and explicitly run size-targeted media conversion,
  MP4, trim, MP3/M4A, GIF/WebP, image conversion/metadata removal, PDF page tools,
  OCR and QR actions. Outputs receive separate names and never replace inputs.
  Cancel, Retry, Reveal and identity-checked Undo are available in Files. HEIC
  decoding depends on installed Windows codecs; Nabbit does not install them.
- **At a glance:** Now playing, a persistent focus timer, battery changes and
  microphone/camera activity use Windows events. The privacy indicator reports
  activity supplied by Windows; it does not record audio or video.

## Optional Tack sync and privacy

Notes start in **Local only** mode and need no account. Connecting Tack is
optional: enter your own HTTPS server, sign in and choose a workspace. Uploading
existing local notes is a separate choice. Connected note/bookmark edits sync
with that workspace and remain available offline; conflicts keep both versions
for review. Clipboard history, Shelf, file jobs and media activity are not synced.

On Windows, only the filtered Tack session cookie and CSRF token enter
Credential Manager, scoped to the server installation. Passwords and recovery
codes are not persisted. Signing out pauses sync, preserves unsynced edits in a
local export and clears the secure session. Local SQLite, revisions and exports
contain note content and are not encrypted by Nabbit.

**Browser sign-in for downloads is per job.** Choosing a browser explicitly lets
yt-dlp read that browser's cookies for the selected job and its bounded recovery
probe. Nabbit does not save a cookie file or remember the browser choice in a
site preset. Normal link staging does not read a browser profile.

There is no telemetry or Nabbit cloud. Staged-link metadata, explicit downloads,
engine updates/health checks, explicit link-title lookups and optional Tack sync
can make network requests. File operations can retain complete local destination
backups for Undo. Read the [privacy statement](PRIVACY.md) for storage,
network, import and cleanup details.

Download only content you own or have permission to save. DRM-protected media
is unsupported. Nabbit is not affiliated with YouTube.

## Architecture

The Tauri v2 application uses React/TypeScript surfaces and a Rust core. A native
Win32/DirectComposition compact island stays resident without collapsed
JavaScript polling; WebView2 supplies larger island, tray, settings, review and
sticky surfaces. Typed events connect them to Rust-owned state.

SQLite stores clipboard history, jobs, notes/outbox/revisions, settings, pins and
file-operation journals in OS app-data. `NABBIT_APP_DATA_DIR` can select a
disposable development profile. Windows clipboard, media, power, UI Automation
and Shell integrations remain in Rust. yt-dlp, ffmpeg and Deno run as separate,
hash-verified sidecars. Tack HTTP and secure-session storage stay in Rust too.

## Development

Windows 10 1809+ and Windows 11, x64 and ARM64, are target platforms. Current
native automated runtime evidence is from Windows 11 x64; simulated platform
providers and cross-built ARM64 packages do not establish physical coverage of
other machines. The [progress log](PROGRESS.md) records measured limitations and
the automated-only scope. macOS/Linux scaffolding is outside v2 Windows acceptance.

Use Node.js 20+, a current stable Rust MSVC toolchain, Visual Studio C++ build
tools and the Windows SDK required by Tauri. Fetch the pinned native sidecars:

```powershell
npm ci
.\scripts\fetch-binaries.ps1 -Target x86_64-pc-windows-msvc
npm run tauri:dev
```

The fetcher verifies archives against `scripts/engine-pins.json`; executables stay
gitignored. Choose `aarch64-pc-windows-msvc` for ARM64. Cross-building also needs
the Rust target, ARM64 MSVC/SDK libraries and Clang for ring. No signing key is
needed for normal local builds.

```powershell
npm run tauri -- build --ci
npm run tauri -- build --ci --target aarch64-pc-windows-msvc
```

These commands build unsigned MSI/NSIS with updater artifacts disabled. x64
outputs are in `src-tauri/target/release/bundle/`; ARM64 outputs are in
`src-tauri/target/aarch64-pc-windows-msvc/release/bundle/`. The
[V7.4 packaging evidence](progress/v2/M12/v74-packaging-audit.md) records both
architectures' hashes, native payloads and static inspection. It does not claim
installation or signed-release testing. V2 development does not create releases,
tags or dispatch repository workflows.

## Automated verification

```powershell
npm run verify
npm run verify:site
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml -- --test-threads=1
```

Licence verification needs cargo-deny 0.22.2 on PATH or the verified helper from
`node scripts/fetch-cargo-deny.mjs`. After dependency or sidecar pin changes,
`python scripts/generate-licenses.py` regenerates offline third-party notices.
Windows conversions use the pinned static GPL ffmpeg as a separate process;
Nabbit does not link libav libraries. Settings → About includes licences,
configure lines and the source offer.

The [screenshot harness](scripts/screenshots/README.md) uses isolated mocked IPC,
light/dark appearance, 1×/1.5× device pixels and exact repeat checks. Install the
locked Chromium with `npm run screenshots:install`. Use a fresh output prefix
for every capture; the full accessibility registry covers 256 app states in
eight appearance/scale/motion combinations. Existing task receipts under
`progress/v2/` distinguish browser fixtures from actual native checks.

The Windows acceptance scripts use disposable app data and dedicated fixture
providers. Task receipts record their exact isolation and coverage. Public
internet media checks are optional and are not acceptance gates. Manual tests,
hosted accounts, installer execution, signing and changes to display settings
are outside the v2 acceptance scope.

The website in `docs/` is static HTML/CSS with bundled fonts, no production build
step, analytics or third-party resource requests. GitHub Pages publishes it from
`main` at milestone pushes. Work is committed directly to `main` with `[skip ci]`;
there are no implementation PRs or task-by-task pushes.
