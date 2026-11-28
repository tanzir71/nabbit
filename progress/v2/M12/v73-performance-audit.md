# V7.3 — release idle budget and tray reclamation

Runtime acceptance passes on release G, frozen J: zero CPU seconds in one cold and two fresh warm trials; five native lifecycle, 17 input plus actual WebView bridge, and 15 recovery/UIA checks pass. See the [independent performance comparison](v73-performance-comparison.json), [acceptance receipt](v73-acceptance.json) and [final secret seal](v73-secret-seal.json). Warm mean-memory headroom remains narrow (10–27 KB) on this machine.

The sections below retain chronological trial notes, including the unchecked state while those trials were failing. Every failed measurement and original log remains; the final section records the accepted release.

## Budget and comparison

The reference is the selected V0.4 **native compact fallback**, not the failed all-WebView trial. Its total app-and-descendant working set was 39,279,594.212765954 bytes mean and 39,510,016 bytes peak. Both current mean and peak must stay within 115% of those values: 45,171,533.344680846 and 45,436,518.4 bytes respectively.

CPU uses summed app-and-descendant kernel plus user CPU time divided by at least 60 seconds of elapsed wall time, expressed as a percentage of one core and rounded to one decimal for the 0.0% gate. Raw CPU seconds/percentages remain in each report. Machine-normalized CPU is supplementary and cannot replace that gate. Child CPU-query handles remain open through exit. CDP, tracing and acceptance-command polling are disabled throughout measurement.

The baseline [V7.2 executable measurement](v73-idle-before-b.json) passed CPU (0.025895% of one core, 0.0% rounded) but failed memory: 47,337,382.95652174 bytes mean and 47,378,432 bytes peak. The executable was still `b8d4904dbd8d9ebbe52d41c5c99d676af7ff32c32fe13f51b6cd0933c57dfdd0`. The final process snapshot included a console host using 11,599,872 bytes. That failure is retained. The initial collector startup failure used the old native window title; its correction identifies the exact owning PID and `NabbitIslandHost` class instead.

## Changes under verification

Release builds now use the Windows GUI subsystem; debug builds retain their console. This removes the background app's unnecessary console host without trimming its working set or changing the budget.

A blocking Rust worker serializes main-window preparation, open, toggle, hide and destruction. Each hide starts a 60-second monotonic deadline. At expiry, the current frontend must acknowledge that it can be discarded. An absent/failed reply retains the window. Open and later hide generations invalidate old replies; creation waits for Tauri's old-window removal, and repeated toggles during destruction cancel each other. The last WebView closing leaves the resident app alive.

The frontend checks once per native deadline, with no collapsed JavaScript polling. Open editors, imports, reviews, busy surfaces and unfinished form input defer reclamation. Form values, including credentials, are inspected locally and are never serialized for this check. A new webview loads the last tab from the existing SQLite settings.

The native lifecycle fixture covers concurrent open requests, an unfinished URL retained for more than 60 hidden seconds, reopening before expiry, stale acknowledgement rejection, actual page/window removal, and a cold DOM restoring the remembered tab. It uses an owned profile, injected cursor and nonactivating windows; it never reads or changes the real clipboard or cursor.

The idle collector also has a warm trial: a second owned instance opens the tray through existing single-instance IPC, and `WM_CLOSE` is posted only to its owned main HWND. The collector verifies hide before teardown and actual HWND destruction at the deadline while the app remains resident, then settles for 20 seconds and measures for at least 60 seconds. CDP and fixture-command polling remain disabled even during this preparation. The same memory/CPU gates apply to cold and warm trials.

## Evidence so far

- [Initial terminal logs](v73-initial-logs.json) preserve exact original bytes in deterministic gzip alongside canonical UTF-8/LF text, including failed attempts.
- Frontend verification passed 618 tests in 58 files; the island's initial JavaScript stays at 104,561/120,000 gzip bytes. The harness-only asynchronous map-removal wait is separately linted.
- Final Rust formatting and strict default all-target Clippy pass. The sequential final Rust test rerun is pending. The previous attempts retain a 20-second existing tool completion timeout and a Windows LNK1104 caused by the overlapping build trying to replace the still-running test executable; no deadline was increased or assertion disabled.
- [Current build/test inputs](v73-build-inputs-d.json) pin the executable, harness and dependency inputs. Earlier input snapshots are historical; their supersession is explicit. No dependency, workflow, scanner configuration or waiver was changed.

## First native release attempt

The [first GUI release](v73-release-build-a.json) is unsigned, has Windows GUI subsystem 2 and SHA-256 `c46b14774c949431a284542b2b8151746af0f35e552412aded08c20834da4967`. The sequential Rust rerun passed 433 tests, eight existing opt-in tests ignored, and documentation tests. No timeout was extended.

The first lifecycle smoke stopped on its real foreground hook: startup counted zero owned activations, while the first concurrent-open check counted one. The owned app was stopped; the failed [native wrapper](v73-lifecycle-a-native.json), [driver output](v73-lifecycle-a.json), [last native response](v73-lifecycle-a-last-response.json) and logs remain. This attempt does not establish lifecycle acceptance or nonactivation.

The correction uses the island's existing explicit `ShowWindow(SW_SHOWNOACTIVATE)` pattern for the acceptance-only main window and matching native hide, scheduled on its UI thread. Normal user opens retain the existing framework show/focus path. Formatting, strict lint, serial tests and the unsigned release will be rerun for that correction before further native measurement.

## Corrected release and first idle comparison

[Release B](v73-release-build-b.json) is unsigned with GUI subsystem 2, SHA-256 `bad42ccc02e2febdca6e055146936ed5aec6f9d107585ef347cca9ebd8c30106`. Its [five native lifecycle checks](v73-lifecycle-b.json) and [owned wrapper](v73-lifecycle-b-native.json) passed with zero real owned foreground events and graceful exit. Actual page/window removal and cold SQLite tab restoration passed. Current corrected-source Rust checks passed 433 tests, eight existing opt-in ignored, documentation tests, strict lint and formatting. [Logs](v73-release-logs.json) preserve the earlier native failure and build/test attempts.

[Cold idle](v73-idle-cold-a.json) passed: zero CPU seconds over at least 60 seconds, 35,553,188.97777778 mean bytes, 35,770,368 peak bytes, no WebView2 processes and no console host. This does not replace the warm gate.

[Warm idle A](v73-idle-warm-a.json) **failed**: 0.03125 CPU seconds / 60.3916072 seconds = 0.051746% of one core (0.1% rounded), mean 47,579,322.18181818 bytes and peak 47,591,424 bytes. The actual main HWND was destroyed after 60.0781348 seconds and the resident app remained alive, with no WebView2/console processes. The V0 reference and both limits are unchanged. V7.3 remains unchecked.

The separate [owned read-only memory profile](v73-memory-a.json) compares module resident pages and private committed memory without altering working sets. Cold → warm: resident image pages 28,123,136 → 37,806,080 bytes; private committed memory 12,206,080 → 15,237,120 bytes. Largest image increases were EmbeddedBrowserWebView.dll (+3,604,480), Nabbit (+2,281,472), combase.dll (+1,212,416), twinapi.appcore.dll (+536,576), explorerframe.dll (+348,160), and clbcatq.dll (+229,376). This diagnostic is separate from the budget sample.

The next correction limits Tauri's process-lifetime async scheduler to two I/O workers rather than this host's 12 logical CPUs, keeping the existing blocking/tool workers. An unused Shell apartment can retire and restart only while no requests are queued/running and its own cached-state probe confirms no drop controllers, active selection transaction or pending clipboard recovery. This check never accesses the clipboard. New submissions are excluded atomically during the probe. Old close callbacks match their lease identity, so they cannot remove a recreated window's drop controller. COM is asked to release only servers it considers unused; active interfaces remain alive. No working-set trimming, sample-period change or budget increase is used.

## Resource-lifetime attempt and remaining costs

Release C (`f052ff5a25f634c1ffcabeae307fec6a25f33bff411c182ace2859a713202423`) passed all 437 Rust tests, eight existing opt-in ignored, documentation tests, strict lint and formatting. Its five [native lifecycle checks](v73-lifecycle-c.json) and [wrapper](v73-lifecycle-c-native.json) passed with zero real owned foreground events, including recreation after resource cleanup. [Cold B](v73-idle-cold-b.json) passed at 0 CPU seconds and 35,248,615.61904762 mean bytes.

[Warm B](v73-idle-warm-b.json) still **failed**: 0.03125 CPU seconds / 60.3530424 seconds = 0.051779% (0.1% rounded), mean 46,372,677.81818182 bytes and peak 46,383,104. The Shell apartment retired, and the runtime had two async workers, but this remains above the unchanged V0 allowance. CPU time in that trial was attributed to the island input worker.

The second [read-only memory profile](v73-memory-b.json) shows private committed memory 11,583,488 → 13,811,712 bytes and resident image pages 28,078,080 → 37,535,744 bytes across cold/warm snapshots. It does not substitute for the budget measurement.

The next change keeps the existing cursor-read cadence, but reuses a prior plain compact input result while the valid cursor is unchanged and far outside the host. Any native wake, cursor/button change, invalid provider, near/web/dirty/drag state or timed surface prevents reuse. Every existing 500ms system poll executes the full state machine. This avoids rebuilding identical activity snapshots and visibility state at 40Hz; it does not disable cursor reads or the geometry/notification fallback.

Unused LFH allocator caches are also offered for actual decommit through Windows [HeapSetInformation / HeapOptimizeResources](https://learn.microsoft.com/windows/win32/api/heapapi/nf-heapapi-heapsetinformation), using the documented version-1 structure and no flags. This releases unused allocations rather than forcing resident pages out or raising the budget. A dedicated owned-heap test checks that live bytes survive. No input file, live application allocation, clipboard contents or external process memory is altered.

Existing V0/V2.7 motion and platform exclusions remain historical and unchanged. An idle measurement does not reclassify the original all-WebView no-go or claim native frame timing, physical display/session changes, installed packages or signed release acceptance.

## Stable-input and heap-cache attempt

Release D (`bebbc1ac50b5236252b7beeaf7f586a1b8aed540c6eaac0200f2c60427056835`) uses frozen G inputs. Formatting, strict default all-targets Clippy, and 441 serial Rust tests pass, with eight existing opt-in tests ignored. Its five native lifecycle checks pass with zero owned foreground events and graceful quit. Seventeen native input cases plus the actual WebView bridge and fifteen recovery/UIA cases pass. The [independent native audit](v73-native-regression-audit.json) fully decodes all seven new PNGs; the maximum is 14,137 bytes. No real cursor, clipboard, session or display changes were used.

[Cold C](v73-idle-cold-c.json) passes. [Warm C](v73-idle-warm-c.json) passes CPU at 0.015625 / 60.3352272 seconds, 0.025896977% of one core, 0.0% rounded, but still **fails memory**: mean 45,840,241.11627907 bytes and peak 45,850,624 bytes. The unchanged limits remain mean 45,171,533.344680846 and peak 45,436,518.4 bytes. Its actual tray HWND was destroyed after 60.9601351 seconds, with no owned foreground activation or remaining WebView2 processes. V7.3 remains unchecked.

The third [read-only memory profile](v73-memory-c.json) shows cold/warm private committed memory 11,390,976 / 12,976,128 bytes, resident image pages 28,217,344 / 37,691,392 bytes, and non-image resident memory 7,065,600 / 8,134,656 bytes. Nabbit itself has 9,261,056 resident image bytes after warming, while its PE code section contains 34,972,976 bytes. Heap-cache cleanup reduced private memory, but does not release live code.

The next trial applies Cargo's documented size optimization (`opt-level = "s"`) to the Nabbit package's release profile only. The [Cargo profile reference](https://doc.rust-lang.org/cargo/reference/profiles.html) explains this setting and recommends measuring its effects. Dependency/sidecar optimization profiles, panic handling, cursor cadence, idle sample duration and all limits stay unchanged. The new executable must pass the same native regressions and both cold/warm idle gates before acceptance.

The updated frontend verification passes 618 tests in 58 files, with the entry manifest byte-identical. Frozen H differs from G only in `src-tauri/Cargo.toml`. Formatting and strict Clippy pass. The first repeated serial Rust run (J) had 440 passes and one failure in the existing locked-source tool test's 20-second completion wait. Its queue/input assertions and deadline are unchanged. An isolated exact rerun passes in 5.71 seconds; full-suite rerun K is required before the next release build. The failed original log is retained.

The full serial rerun K subsequently passes: 441 tests, zero failures, eight existing opt-in ignored, with main/doc tests green. Its process returned exit zero before release E compilation began. [Quality logs](v73-size-quality-logs.json) retain both the failed J run and the exact isolated/full reruns in canonical text and lossless original archives.

## Package-only size trial and release-wide optimization

Release E (`3ab41d697a088bae1d59a02955266e7f9408c58affbaebd90f35ac48ba3693d9`) is unsigned, GUI subsystem, 50,430,976 bytes versus D's 55,861,760. [Warm D](v73-idle-warm-d.json) still **fails memory**: mean 45,460,236.190476194 and peak 45,469,696 bytes. CPU passes at 0.015625 / 60.1304881 seconds, 0.025985154% of one core, 0.0% rounded. Zero WebView2 processes remain. This failed trial and its [logs](v73-package-size-logs.json) remain unchanged; no lifecycle acceptance is claimed for E.

Frozen I changes the Rust release profile to size optimization plus ThinLTO across the release host. Native sidecars are unchanged. [Parsed profile comparison](v73-release-profile-comparison.json) and the [exact preceding manifest](v73-release-profile-h.toml) establish that all other manifest data is identical, with no dev/test profile changes. All 22 other frozen source/dependency inputs and the frontend manifest are byte-identical to H. Therefore the default all-target Clippy and serial K test results remain applicable; final formatting passes again. The new release requires fresh native regressions and cold/warm idle measurements; V7.3 remains unchecked until they pass.

## Release-wide size trial and recurring idle work

Release F (`e1b5bbfc004a756c3eee3c783c440737bc05f73aa1d6c1d3b3a77356dd2b9cf1`) is unsigned, GUI subsystem, 44,124,672 bytes. [Warm E](v73-idle-warm-e.json) still **fails**: CPU 0.03125 / 60.514192 seconds = 0.051640779% of one core, 0.1% rounded; mean working set 45,269,793.39130435 bytes. Peak 45,277,184 passes the unchanged peak limit, but the mean exceeds its limit by 98,260.0466235 bytes. No WebView2 processes remain. The [original logs](v73-thin-logs.json) remain; no full native acceptance is claimed for F.

The input and retention threads each account for 0.015625 CPU seconds. Retention previously slept one second and checked shutdown 10,800 times between its three-hour collections. The correction uses an interruptible monotonic three-hour wait with explicit shutdown unpark; collection frequency and initial collection stay unchanged. Early/spurious wakeups retain the deadline. New tests cover startup, early wake and prompt three-hour cancellation. Input reuses one host-presence snapshot per iteration instead of acquiring the same lock twice; cursor/system cadence is unchanged.

The unused COM/heap-cache offer is now a one-shot task one second after last-WebView destruction, allowing asynchronous controller teardown to release additional allocations. It rechecks the current WebView map on the UI thread and skips cleanup while any WebView exists. COM still controls unused-server unload, and HeapOptimizeResources only decommits unused allocator caches. There is no repeated cleanup timer, working-set trim, measurement-duration change or budget adjustment. Frozen J and new strict Rust checks are required for these source changes.

Frozen J's [formatting, strict default all-target Clippy and serial tests](v73-retention-quality-logs.json) pass: 443 tests, zero failures, eight existing opt-in ignored, with main/doc tests green. Both new retention deadline/shutdown tests pass. The test process returned terminal zero before release G began. Frontend sources and the build manifest remain identical to the passing 618-test verification C.

## Final release G acceptance

Release G (`0d785d5d91e26edb5260d6bdad9c24548671e2167d720721adfbb880c159a240`) is unsigned, GUI subsystem, 44,107,776 bytes and matches frozen J. [Cold F](v73-idle-cold-f.json) passes at zero CPU seconds over 60.4980444 seconds; mean working set 34,940,050.28571428 bytes, peak 34,979,840. [Warm F](v73-idle-warm-f.json) passes at zero CPU seconds over 60.6077618 seconds; mean 45,161,378.90909091 bytes, peak 45,170,688. Retention CPU is zero. There are no remaining WebView2/console processes or owned foreground activations.

The first warm mean has only 10,154.4355899 bytes of headroom against the unchanged mean limit. A second fresh [warm G trial](v73-idle-warm-g.json) therefore checks repeatability: zero CPU seconds over 60.3151135 seconds, mean 45,144,291.55555555 bytes, peak 45,154,304, passing both unchanged limits. Its mean headroom is 27,241.7891253 bytes. The [independent comparison](v73-performance-comparison.json) recomputes all raw samples, elapsed/CPU values, means, peaks and V0 ratios for the cold and both warm trials; all observed process names are only `nabbit.exe`. No trial or limit was replaced to obtain acceptance. These results do not establish universal working-set headroom.

All five [actual popover lifecycle checks](v73-lifecycle-g.json) and their [native wrapper](v73-lifecycle-g-native.json) pass, including actual HWND destruction, restored SQLite last tab and graceful quit, with zero owned foreground activations. The [native regression audit](v73-native-regression-audit-g.json) records 17 input cases, actual WebView caller/rectangle/drag validation and 15 external MTA recovery/UIA cases. All seven new release-G PNGs fully decode below 300,000 bytes and match the inspected release-D pixels exactly. The receipt also decodes the seven retained D PNGs and pins all 14; the 5,820 prior M12 PNGs remain unchanged. [Accepted release logs](v73-accepted-release-logs.json) preserve exact originals and canonical text. No signing, bundle installation, real cursor/clipboard/global input, account/profile, physical session or display-setting operations were introduced.
