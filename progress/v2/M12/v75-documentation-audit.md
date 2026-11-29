# V7.5 — Documentation, landing and final acceptance

This task completes the local functional Definition of Done. M12 publication is
separate: the current public site is M11, and M12 remains unchecked until its
milestone push and live source/deployment verification. No release or tag is made.

## Documentation and landing

README describes the implemented Windows features, modes, shortcuts and source
builds. PRIVACY documents optional Tack sync, Credential Manager sessions,
unencrypted local notes/exports and cookies-from-browser as an explicit per-job
choice, including retries. The obsolete simulated demo and its links are removed.
The landing retains pre-release Follow the build CTAs because no release exists;
it does not advertise the deferred desktop board.

The Files section uses three lossless WebPs from actual compiled UI captures,
with original screenshots, source hashes and RGBA equality checks. Its fixture
labels distinguish sample data from user data. The social card is also a real
fixture-labelled Peek/Files composite. Mobile layout no longer leaves a large
empty composite slot or clips its caption. Original retired SVGs are preserved.

Final landing C has eight desktop/mobile, appearance and scale contexts, 78
lossless PNG tiles, complete page reconstruction hashes, 24 default axe scans and
eight keyboard/focus contexts. The earlier A/B page captures and failures remain.
There are 74 fetched assets and 406,243 transferred bytes excluding fonts, below
the unchanged 500,000-byte limit. Figma references are desktop 27:220, mobile
31:933, Files 49:1132/49:1150, privacy 29:939 and footer 29:1097.

The final image audit fully decodes all 636 new PNGs; the largest is 288,665 bytes.
All 5,834 parent M12 PNGs remain byte-identical. Source mapping names 30 runtime
screen families and seven additional evidence groups. It verifies the accepted
256-state/2,048 appearance-scale-motion matrix and eight Foundations combinations.
Production frontend components, views, styles and assets are unchanged from V7.2;
the root differs only by the separately tested nonvisual tray-idle hook. Deferred
section-14 designs and the existing native OS menu pixel exclusion remain explicit.

## Current source, packages and performance

Final source snapshot E freezes 39 source/resource inputs and six sidecars. Five
Rust files differ from the parent: stable native input cache invalidation and
unused database-cache reclamation after the last WebView closes. Complete system
facts are still polled every 500ms, cursor/near/drag cadence is unchanged, native
wakes and reconciliation failures invalidate the cache, and hidden or unfinished
fades cannot reuse it. SQLite cleanup uses a nonblocking connection lock, releases
only unused statement/page caches, preserves data and leaves cache policy intact.
The new regression test measures cache reduction, busy-connection skipping and
preserved settings/history/table rows. No working-set trimming is used.

Frontend verification C passes 618 tests in 58 files. Formatting F, strict default
all-target Clippy F and the exact full serial Rust D command pass 444 tests with
eight pre-existing opt-in ignores; main/doc tests also pass. Initial island JS is
104,561/120,000 gzip bytes. Ten package-verifier unit tests also pass.

Unsigned MSI/NSIS builds C pass for x64 and ARM64. Static audits verify all 44
payload instances, eight unsigned-status reads, architecture, sidecars/resources,
exact URI registration and cleanup metadata. MSI/NSIS app variants differ only
by the verified three-byte Tauri bundle tag. The actual extracted x64 NSIS app is
68e17340513ddd768e1a5833143208acfd35134f19dd79808342c55ceecfa55b.
ARM64 runtime is not claimed. No installer is executed or installed.

| Trial | Seconds | CPU seconds | Rounded one-core CPU | Mean working set | Peak |
|---|---:|---:|---:|---:|---:|
| Cold C | 60.4653687 | 0 | 0.0% | 44,030,094.88 B | 44,208,128 B |
| Warm D | 60.4928356 | 0 | 0.0% | 44,886,406.10 B | 44,896,256 B |
| Warm E | 60.5141258 | 0.015625 | 0.0% | 44,970,081.52 B | 44,978,176 B |

All three trials pass the original native V0 limits: mean 45,171,533.344680846 B,
peak 45,436,518.4 B. Warm mean headroom is about 285 KB and 201 KB on this host;
this is not a broader-host performance claim. Both warm trials observe actual
hidden HWND destruction before settling and sampling. Every trial has one native
process, zero WebViews, no owned activation and no foreground changes. Raw samples
are independently recomputed; the CPU requirement uses its specified one-decimal
precision, not a claim that every trial used zero CPU seconds.

Earlier failures remain: warm B used 0.03125 CPU seconds and rounded to 0.1%; the
c93e757 warm C used zero CPU seconds but exceeded mean memory by about 35 KB.
The next candidate changed source before new cold/two-warm trials. No unchanged
retry was selected to turn those performance failures green. The real-foreground
diagnostic was initially misinterpreted: the benchmark uses an injected empty
foreground, so real desktop maximization does not explain that failed trial.
Snapshot E corrects D's inherited pre-fix purpose wording; D's actual working
hashes and all older package/report bytes remain historical.

## Current native and service acceptance

The selected runtime passes context F (11 cases), registry H (24 default preset
pairs plus two GPS jobs, all 17 tools/24 extension classes), Windows D (14), input
C (17 plus actual WebView IPC), accessibility C (seven AX/keyboard cases and
passive Windows UIA), visibility F (28 scenarios), activity F (33 checks/104 typed
events), production surfaces G (nine), recovery C (15) and lifecycle C (five).
Visibility confirms both native shapes at 1x/1.5x with alpha 255/89/0, unchanged
fallback sampling and an idle scheduler that remains blocked. Surface checks keep
all 36 clipboard rows/filter/search/scroll state across destruction, use a real
disk-backed AdditionalObjects File for Shelf routing, stage text/URL review and
prove no download was enqueued. Lifecycle checks retain unfinished drafts beyond
60 seconds, reject stale deadlines, destroy the actual HWND and restore the tab.

Tack D (five) and Notes/Links F (19) pass browser-to-typed-IPC-to-real-Rust-service/
SQLite cases against the owned in-process fake. They reuse the hash-checked
default-feature binary from the complete 444-test gate. Secure-storage, logout,
export-failure and password/error-redaction tests pass; the secret scanner is not
used as a substitute for runtime credential proof. No hosted account, user browser
profile or real system clipboard is used.

Tool source-parity B verifies 22 production executor files, unchanged algorithms,
presets, engine pins and locked dependencies apart from the already reviewed V7.1
safety guards. The 12 earlier long size cases and six codec/duration/metadata
cases retain explicit source-equivalence evidence; they are not labelled fresh
runs. New default jobs preserve original hashes/dates, avoid overwrite and persist
their results. Existing owned move/journal/undo acceptance remains applicable.

Capture failures and both frames are retained. Context E differed at 553 slider
pixels by one intensity level; registry G differed at 724 chip/track pixels by up
to 20. Context F uses one fixed DPR raster warmup; registry H also validates clip
containment, waits a fixed 500ms after raster warmup and records viewport/hover/
animation state. Two final PNGs must still be byte-identical: no tolerance, pixel
edits, rescaling or retry-until-pass. H's AVIF viewport was already 460x392, so a
440px viewport is not asserted as its proven cause. The visibility driver now
reads a fresh native snapshot after waiting for the DOM fade, rather than asserting
the earlier entry snapshot; its existing timing/opacity/hit-area checks remain.
The failed E observation is retained; the passing F run does not by itself prove
the exact timing of that earlier race.

Legacy activity probes do not own a managed Drop DOM; native drop/drag/interaction
is asserted there, with actual production Drop ownership tested separately in G.
Drivers keep the owned tray open during interactions/long jobs; real hidden
reclamation is checked separately. No IPC mutation is replayed.

## Definition of Done and publication boundary

| Item | Local proof | M12 work |
|---|---|---|
| 1. Public repo/live landing/all milestones Done | Fresh B proves public/main, no releases and current live M11. Local final landing passes source, raster, accessibility and transfer checks. | Publish M12/13 Done rows and verify exact live bytes. |
| 2. Checked/pushed build loop; no repo workflow invocation | Local task commits use skip-ci; two historical CI IDs are unchanged and all other runs are built-in Pages. | M12 milestone and append-only live verification push. |
| 3. Mandatory checks, screenshots/a11y and Windows smokes | Current gates and native/service evidence above; exact-index secret sealing guards the task commit. | Current milestone gates and publication proof. |
| 4. Release idle CPU/memory | Three current extracted-release trials pass unchanged CPU and V0 +15% mean/peak limits. | Preserve evidence; no other-host claim. |
| 5. Island/downloads/notes/links/tools/no-overwrite/undo | Current native/bridge/default jobs, complete Rust suite and named source-equivalent media/move/undo proof. | Carry existing larger-WebView frame/motion limits without relabelling failures. |
| 6. v0.1 explicit download/privacy/retention/no telemetry | Current Windows smoke and negative/source checks; no telemetry behavior/dependency added. | Source identity and live proof. |
| 7. Figma screen coverage | Explicit screen map, accepted matrix, fresh native/site/Nab/Files evidence and immutable historical PNGs. | Commit/public hash verification. |
| 8. Session security and privacy | Current secure-storage tests, updated privacy and exact staged/full-index default-rule scans including archives/sealing metadata. | Preserve the final index and scanner receipts. |
| 9. Automated-only scope | Existing v2 Not automated entries cover physical platforms/displays, real accounts/profiles, installer/signing and OS menu pixels. | No new waiver or human test request. |

Exact source/report/image/log pins are recorded in v75-acceptance.json. Originals
are retained in deterministic gzip alongside canonical text; 21 PowerShell JSON
reports compare equal before/after presentation normalization. The final staged
and whole-index scans include sealing metadata, default Gitleaks rules, decode
depth five, archive depth one, no file-size cap and the unchanged historical
fixture ignore. The commit barrier must prove the final index and zero findings
before any task commit. No V7.5 task push, PR, tag, release, signing, installation,
workflow edit/dispatch, global input, cursor/clipboard or OS setting action occurs.
