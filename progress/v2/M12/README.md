# M12 — v2 complete

## Post-M12 Windows release

[Nabbit v2.0.0 for Windows](https://github.com/tanzir71/nabbit/releases/tag/2.0.0)
is published from `dd4f346` with unsigned x64/ARM64 MSI and Setup EXE installers
and SHA256SUMS. All five public asset bodies were downloaded and rehashed. The
three Download for Windows CTAs and release metadata pass local layout, links,
24 default axe scans and eight keyboard contexts. [Live proof](release20-site-live.json)
verifies all three public buttons, 74 exact asset bodies, the Latest
redirect and built-in Pages run `46248351008` for site commit `a0458dc`.
Repository workflow IDs, attempts and timestamps are unchanged. See the
[release audit](release20-audit.md), [readiness](release20-readiness.json),
[installer hashes](release20-assets.json) and [original logs](release20-quality-logs.json).
Existing physical-platform, installer/signing and motion limits remain.

## M12 publication checkpoint

M12 is published from milestone commit `45feb3b` on main; application commit
`a78d90c` remains unchanged. The [live proof](m12-live-check.json) verifies all 13
milestones Done, 76 exact public asset bodies, nested custom 404 and all
6,556 M12 PNG bodies. Built-in Pages run `46231440777` succeeded; repository workflow
IDs, attempts and timestamps are unchanged. M12 was checked only after this proof.
No release, tag or PR was created; Follow the build CTAs remain as required.
The [publication record](m12-publication.json) records this append-only closeout.

The [requirement audit](m12-dod-audit.md), [task/source/package/PNG audit](m12-task-audit.json),
[readiness report](m12-readiness.json), [original quality logs](m12-quality-logs.json),
[landing capture/repeat checks](m12-landing-a-browser-checks.json),
[lossless PNG tiles](m12-landing-a-tiles.json), [accessibility](m12-final-a-accessibility.json)
and [remote baseline](m12-prepublication.json) identify the final evidence.
Fresh gates pass 618 frontend tests, 444 serial Rust tests (eight existing opt-in
ignores), fmt, strict default all-target Clippy and site verification. Eight
landing contexts, 24 default axe scans and eight keyboard/focus contexts pass.
All 6,556 M12 PNGs fully decode below 300,000 bytes; 6,470 earlier PNGs are
unchanged. The landing transfers 405,374/500,000 bytes excluding fonts.

Automated reproduction commands are in the requirement audit. To run the app
from source: `npm run tauri:dev`; Alt+Space opens the island; Notes/Clipboard/Files
and Settings expose the implemented surfaces. Tack remains optional. Unsigned
x64/ARM64 packages are inspected locally; no installer execution, physical ARM64,
signing or additional platform/motion/menu-pixel claim is made.

## V7.5 application checkpoint

V7.5 updates documentation/privacy, removes the simulated demo and publishes real fixture-labelled Files/social captures. Its [audit](v75-documentation-audit.md), [independent acceptance](v75-acceptance-checks.json), [native checks](v75-final-native-audit-c.json), [screen map](v75-screen-map-d.json) and [sealed source receipt](v75-acceptance.json) identify the final current source and evidence. Four unsigned x64/ARM64 packages pass static inspection; current x64 native/service acceptance and cold/two-warm idle trials pass unchanged limits. CPU rounds to 0.0% in each; raw CPU is 0 / 0 / 0.015625 seconds and warm means are 44.886/44.970 MB, retaining 201–285 KB mean headroom. All 636 new PNGs decode below 300 KB; 5,834 historical M12 PNGs are unchanged. Final quality is 618 frontend/444 Rust tests (eight prior opt-in ignores), format and strict Clippy. The site passes 24 axe scans, eight keyboard contexts and a 406,243/500,000-byte transfer budget. Every failed attempt remains explicit. Physical ARM64/installer/signing and earlier frame/platform/menu exclusions remain. M12 is the next milestone pass; pre-release Follow the build CTAs stay until an actual release exists.

## Earlier task checkpoints

The following entries retain their original checkpoint status and evidence; the current status is summarized above.

M11 is published. V7.1–V7.4 are complete within the automated scope; V7.5 and M12 remain unchecked. No M12 push or release has occurred. The [V7.3 acceptance receipt](v73-acceptance.json), [performance comparison](v73-performance-comparison.json) and [audit](v73-performance-audit.md) pin the passing release, native checks and all retained failed trials. Its cold and two fresh warm idle trials each use zero CPU seconds over at least sixty seconds and satisfy the original native V0 +15% mean/peak memory limits. Warm mean headroom is only 10–27 KB on this machine; this is not a broader-platform performance claim.

V7.4 builds unsigned MSI and NSIS packages for x64 and ARM64 with native app/yt-dlp/ffmpeg/Deno payloads, all configured resources and `nabbit://` metadata. [Packaging audit](v74-packaging-audit.md), [independent checks](v74-acceptance-checks.json) and the [receipt](v74-acceptance.json) pin all four packages and 44 expected payload instances. Read-only queries, static extraction and eight unsigned-status reads pass; no installer is executed or installed. ARM64 required a non-admin Rust target and a hash-verified portable Clang available only to the child build. The actual extracted x64 app passes cold and two fresh warm idle trials with zero measured CPU seconds and unchanged memory limits; warm mean headroom is about 14 KB. All 5,834 existing M12 PNGs are unchanged. ARM64 physical runtime and earlier motion/platform exclusions remain explicit. Documentation, site/demo wrap-up and the full Definition of Done remain V7.5/M12.

The [edge-case audit](v71-edge-audit.md) records current findings and unresolved verification. It is a work log, not an acceptance receipt.

The first V7.1 changes add measured virtualization above 200 checklist items, preserve focused editors while scrolling, keep stable IDs and unknown metadata, support keyboard traversal and RTL text, normalize Tack `index.html` base URLs, and retain running jobs' engines until publication can safely replace the binaries.

[Long-list browser evidence](v71-long-lists-d-screenshots.json) has 12 light/dark, 1×/1.5× production-preview captures with exact repeats. The failed sticky-overflow capture is retained. Preview IPC is mocked; these captures do not prove native lifecycle or release performance. Native release acceptance will be rerun after the remaining hardening changes.

The [initial development checkpoint](v71-initial-checkpoint.json) records 591 frontend tests, 400 serial Rust tests (8 existing opt-in ignored), formatting and strict default all-targets Clippy passing. Its manifest matches the 12 browser captures. [Original logs](v71-initial-logs.json), [Rust quality logs](v71-initial-rust-quality.json), and [PNG decoding](v71-initial-png-audit.json) preserve the first attempts. This is uncommitted task work; full task acceptance and the single V7.1 commit remain pending.

## Large bookmark imports

The [bookmark hardening checkpoint](v71-import-checkpoint.json) records 596 frontend tests, 408 serial Rust tests (8 existing opt-in ignored), formatting and strict default all-targets Clippy passing. The 27 targeted bookmark tests include bounded fragmented parsing, Unicode, input limits, 10,001-link import/undo after restart, folder-label union and transactional cancellation, including a second thread and final progress tick.

[Sixteen current browser captures](v71-large-imports-e-screenshots.json) repeat exactly, have zero default axe violations or incomplete results, and exercise pagination/global search and pending/cancelled import UI. Their pixels match the earlier captures before the locked-input licence metadata refresh. The 47 current PNGs, including all failed captures, fully decode below 300,000 bytes. [Logs and original archives](v71-import-logs.json) retain failed attempts; [complete aggregation output](v71-import-checkpoint-output.json) supplements its initial self-observed output prefix.

Cargo package-scoped dev cleanup recovered 96.3 GiB after a disk-full build failure; the release executable remained byte-identical to M11 at that checkpoint. The broad shell cache deletion was rejected before execution. The direct HTML parser dependency uses the already-locked html5ever version; only the Cargo.lock dependency edge and generated notice input hash changed, with all licence contents preserved. No M12 commit or push occurred in that checkpoint.

## Native recovery, accessibility and bookmark ownership

The [native hardening checkpoint](v71-native-checkpoint.json) records that checkpoint's verification: 596 frontend tests, 416 serial Rust tests (8 existing opt-in ignored), formatting and strict default all-targets Clippy pass. The island's initial JavaScript was 104,191 / 120,000 gzip bytes. An unsigned no-bundle release was built with the Tauri CLI; that executable's SHA-256 is `82c3b3589af51af832208c66c56795a054efe61ba5de5a49bbe8f91b07b20f37`.

[Thirteen owned native checks](v71-recovery-c-checks.json) verify actual Windows UI Automation names from an external MTA client, full Unicode download titles, common-control tooltip text, media metadata changes without a renderer commit, session lock/disconnect and suspend hiding, expanded WebView destruction, rejected inactive-session wake, compact recovery, one provider resubscription for an automatic/user resume pair, and topmost recovery above another owned nonactivating fixture. The final run places injected input inside the hit target and proves a fullscreen-permitted alert remains hidden and noninteractive during session lock. The owned tray `TaskbarCreated` handler runs and its Shell icon rectangle remains available. These are direct owned-window notifications, not a physical session change, Explorer restart or broadcast.

Two passing runs repeat both native PNGs exactly. The first failed media fixture (paused media is intentionally excluded by activity policy), its screenshot, final control response and logs are retained. All 52 current PNGs, including earlier failures, fully decode below 300,000 bytes; original logs are archived with deterministic gzip alongside canonical UTF-8 text. [Completed checkpoint output](v71-native-checkpoint-output.json) records the aggregation's output after it finished.

Bookmark owner teardown now cancels every session belonging to a destroyed window. New concurrency tests prove that SQLite waits do not hold the service lock, closure does not cancel another window's import, and an older preview cannot replace a newer selection.

V7.1 remained unchecked and uncommitted at that checkpoint. The subsequent pass below resolves several of its remaining edge cases.

## Queue, file stability and Tack compatibility

The [edge checkpoint](v71-edge-checkpoint.json) records 597 frontend tests, 427 serial Rust library tests (8 existing opt-in ignored), strict default all-targets Clippy and formatting passing. The additional real Windows Shell move/undo-after-restart test passes on owned temporary files. The exact all-target task-wide Rust command and staged Git/scanner receipts remain part of the final task gate.

Enqueue, playlist batches, resume and recovery now atomically reject the same canonical link with the same frozen options while preserving distinct choices and terminal history. Concurrent SQLite connections accept one copy; batch failure rolls back new rows and preset changes. [Ten release-manager checks](v71-download-edges-a-checks.json) also verify disk-full failure/progress, persistence after restart and explicit recovery of the existing row to an owned output folder.

File operations reject temporary download names, compare metadata across one bounded quiet interval per batch and hold resident-file sharing guards through the operation. Cloud placeholders remain metadata-only. Tests cover growing files, concurrent writers, unconsumed blocked plans, tool submission and actual IFileOperation compatibility. Server versions remain authoritative across a 2099-to-1970 clock rollback; unknown Tack colour keys survive unrelated edits and render as the default. HTTP 413 preserves the exact card/outbox across restart, while oversized local records are rejected without replacing saved data.

The current unsigned release executable is `99d30f2b585613f179550539f5cf0248edde0cc32c374b4ac3ffb15b1f5e013a`. It passes [13 recovery/UIA cases](v71-recovery-d-checks.json), [17 input cases](v71-native-input-a-input-checks.json), [28 visibility cases](v71-native-visibility-b-visibility-checks.json), and [expanded-monitor removal / mid-opening DPI regressions](v71-native-acceptance-a-acceptance.json). The 49 measured WebView morphs still exceed the V0 two-drop comparison; the approved native compact fallback is retained. V7.3 performance is not complete.

[12 unknown-colour views](v71-colours-b-screenshots.json), [12 long-checklist views](v71-long-lists-e-screenshots.json) and [16 large-import views](v71-large-imports-f-screenshots.json) repeat exactly against the current build. The 28 long-list/import images are byte-identical to the previous checkpoint. All default axe scans on the 28 colour/import views have zero violations and incomplete results. All 124 current PNGs, including failed captures, fully decode below 300,000 bytes. Failed attempts and 33 original logs are retained; [completed aggregation output and trace archives](v71-edge-checkpoint-output.json) supplement the checkpoint.

V7.1 remains unchecked and uncommitted pending the final requirement-by-requirement audit, including visible unsupported-drop feedback and complete title-tooltip coverage, then exact task-wide checks and Git/scanner receipts. V7.2–V7.5/M12 remain pending; no task commit or milestone push has occurred.

## V7.1 acceptance

The [final staged acceptance receipt](v71-acceptance.json) pins the source and every M12 artifact. The [requirement audit](v71-edge-audit.md), [current checkpoint](v71-feedback-checkpoint.json), [completed output](v71-finalization-logs.json) and [secret scans](v71-secret-scans.json) retain the evidence and its limits.

All required task checks pass: 604 frontend tests, 429 serial Rust tests plus binary/doc targets, formatting, strict default all-targets Clippy and a current unsigned no-bundle release. Its SHA-256 is `2e9bf0d7aaceb64aebb1a70bf03f59bdb69af52a8aba7fe2c1c714410e623609`. The additional real Windows Shell move/undo test passes on owned files.

The current build has 80 exact-repeat browser views; 68 default axe scans have zero violations and incomplete results. Forty checklist/import/colour captures match the earlier pixels exactly. Current-release acceptance passes 15 recovery/UIA cases, 17 input cases plus visible rejection after native drag release, and ten queue/disk-full/recovery checks. The native tooltip preserves more than 4096 characters and changes its tail even when the bounded UIA name stays unchanged. All 236 M12 PNGs, including failures, fully decode below 300,000 bytes.

The harness now retains completed and failed captures when a later scenario fails, without publishing a passing manifest. Failed default-timeout attempts remain; only the two 10,001-record JSDOM tests get 15 seconds, preserving their dataset and assertions. The prior 49-morph/V0 comparison still exceeds the two-drop budget and retains the approved native compact fallback; it does not complete V7.3.

V7.2 accessibility across every surface is next. Packaging, documentation/site wrap-up and milestone publication remain V7.4–V7.5/M12. This task is committed directly to local main with skip-ci; no PR, tag, release or milestone push.
