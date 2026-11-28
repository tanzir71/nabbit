# V7.2 accessibility audit

Final acceptance is recorded in `v72-acceptance.json`; `v72-secret-seal.json`
records the secret-scan evidence. Historical attempts remain separate from the
passing final runs. V7.3 performance, V7.4 packaging, V7.5 docs/site and M12
publication remain outstanding.

## Implemented changes

- Shared controls have a two-pixel focus outline. Native datetime segments retain
  an outline through focus-within. Focused checklist Remove buttons become
  immediately opaque in both the editor and sticky windows, without waiting for
  the hover opacity transition.
- Island keyboard traversal includes disclosure summaries and excludes controls
  skipped by closed details. Native/ARIA modals own their editing/dismissal keys.
  Notes capture retains its specified Tab-to-editor behavior; the audit traverses
  surrounding controls in reverse instead of invoking that action accidentally.
- Download queue menus focus their first action, handle arrows, Home/End and
  typeahead, and return focus after dismissal or a job action.
- Folder previews and sticky options are named nonmodal dialogs. Keyboard entry
  focuses their controls; leaving dismisses them before background focus stays
  covered. Escape/Close restores the trigger. Add note text focuses its newly
  mounted sticky editor once.
- Generic action errors now have an alert and a separate Dismiss control inside
  the island hit surface. Native checks verify the 400-pixel pill, 416-pixel
  padded hit rectangle and restoration after dismissal.
- First-run acknowledgement uses a native HTML modal. Hidden structural headings
  identify modules, recent notes, queues and Settings load failures. The labelled
  disabled-controls preview container has a group role.
- Small status text uses danger/strong (#AF2F2F light), warning/strong (#905500
  light), or existing secondary text. Original base colours, soft fills, spacing,
  type sizes and geometry remain. These foreground changes intentionally correct
  the original Figma small-text contrast. Focused pin paths/slots use readable
  secondary text on their hover/focus surface. App/site tokens remain generated
  from the same 38-token source.

## Final automated evidence

- `v72-matrix-b-shards.json`: four disjoint 64-state registry partitions, each
  running light/dark, 1x/1.5x and normal/reduced motion. All 2,048 rows passed.
  Original reports are preserved as `v72-matrix-b-part-*-accessibility.json.gz`.
  Each retains whole-document default axe results, keyboard samples, icon labels,
  motion checks, mock IPC traces, fixture hashes and source/build/asset integrity.
- `v72-app-raster-a.json`: independent verification of the complete registry,
  absence of overlap, identical audit sources/builds, all eight combinations,
  PNG hashes/dimensions/byte limits and complete Pillow decoding. Each final
  focus capture is byte-identical on its repeated readback.
- `v72-foundations-d-accessibility.json` and `v72-foundations-d-raster.json`:
  all eight development-preview combinations passed. The fifth components entry
  is excluded from the four-entry production release.
- `v72-site-a-accessibility.json`: eight responsive/theme/scale contexts and 24
  default axe scans passed, with conservative proofs for every indeterminate
  contrast result. Site verification passed at 420,038 bytes excluding fonts.
  Regenerating the OG source pin left its 78,876-byte image unchanged.
- `v72-release-build-c.json` and `v72-release-signature-c.json`: current unsigned
  no-bundle executable b8d4904dbd8d9ebbe52d41c5c99d676af7ff32c32fe13f51b6cd0933c57dfdd0.
  Initial island JavaScript is 104,561/120,000 gzip bytes.
- `v72-native-a11y-i-*`: seven actual release WebView accessibility/keyboard checks,
  passive Windows UI Automation names, focus and native hit rectangles. Owned
  note/folder fixtures exercise controls without file actions or clipboard writes.
- `v72-native-input-b-*`: 17 native input cases plus real WebView caller/bridge,
  drag-lifetime and adaptive polling checks (2 far / 35 near samples per 1,100 ms).
  `v72-native-recovery-b-checks.json` records 15 owned recovery/UIA checks.
- `v72-auxiliary-raster-e.json`: independently verified native/site report and PNG
  hashes, all 24 site scans and 11 fully decoded focus captures.
- `v72-raster-catalog.json`: all 5,820 M12 PNGs, including historical failures,
  fully decode; maximum 197,851 bytes. All 236 prior V7.1 PNGs remain unchanged.
- `v72-verify-c.log`: npm verification passed 608 tests in 57 files, typecheck,
  lint, generated asset/licence checks, four-entry build and bundle budget.
  Rust inputs are unchanged from the passing V7.2 fmt, strict default all-target
  Clippy and exact serial cargo-test run: 429 passed, eight existing opt-in tests
  ignored; binary/doc targets green. Original command logs are preserved below.

## Live inspection and contrast

The inspector samples focus immediately after each keyboard delivery. It checks
outline width, effective opacity, viewport position and hit-test exposure. It
waits only for finite fixture-opening island morphs before starting the scan;
there is no per-key delay to hide focus transitions.

Clipped one-pixel native sheet inputs remain keyboard tab stops. Their clipped
outline is not accepted as the visible indicator; the inspector continues to
its existing two-pixel radio/checkbox proxy. `v72-control-stills-b-*` shows these
unchanged controls focused. Native range-thumb declarations are inspected because
Chromium returns the input's style for getComputedStyle(range, thumb); the
focused trim stills independently show their existing two-pixel outlines.

All original axe incomplete nodes remain in the reports. The overlap review
reads computed foreground/opaque background colours, clipped text rectangles
and hit-test samples. It rejects unknown reasons, unsupported compositing and
insufficient contrast. Short numeric pin labels are checked as text. The
independent Python verifier recomputes ratios and matches each review to its
original node. No axe rules, nodes or surfaces are excluded.

## Retained failures and fixture corrections

The baseline retained 2,048 rows: zero axe violations, 103 missing-focus samples
and three premature compact-error geometry assertions across 46 failed rows.
Repeated diagnostics failed 20/24 editor cases and 56/60 sticky/disclosure cases;
the corresponding injected immediate-focus proposals passed 24/24 and 60/60.
Those diagnostic proposals are not production acceptance results. The final
compiled-build matrix is the acceptance evidence.

The 256-state corrected probe caught three covered sticky-option background
controls, plus 21 inspector samples that selected a clipped native input instead
of its visible proxy. `v72-corrected-b-*` subsequently passed all 72 targeted
appearance/motion cases before the full final run.

Native attempt E passed its seven WebView checks but stopped at the required
MTA apartment guard; later runs use pwsh -Mta and the helper checks this before
launch. Attempt G retained a held-drag failure and 11 transient fixture I/O
retries. Move-Item -Force could remove the previous provider file briefly. The
helper now publishes JSON with atomic File.Replace (typed null backup) or a
first-file move. The PowerShell binding error in attempt H is retained too.
Current native input, missing-provider fail-closed and recovery checks passed
with the original timeouts and unchanged production four-ms fail-closed logic.
External non-Nabbit foreground changes are recorded separately; zero Nabbit
foreground activations are enforced. No real cursor/global input or OS display
change is used.

Original JSON is preserved losslessly in deterministic gzip archives. The
90,408,296-byte baseline is split at line boundaries into three valid gzip
fragments below five MB each; concatenating their decompressed bytes in the
order in `v72-matrix-a-summary.json` reproduces its original SHA-256. Raw originals
also remain locally under `.tools/v72-original-reports/`. Readable summaries do
not replace those original bytes. Failed PNGs are unchanged.

`v72-log-preservation-a.json` and `v72-log-preservation-b.json` pin 133 canonical
UTF-8 command/native-stderr logs and exact original gzip bytes. Interactive
Narrator/JAWS/NVDA, physical OS/hardware variations and the existing section 0.2
exclusions remain listed in PROGRESS.md. No PR, tag, release, installer execution,
signing request or V7.2 milestone push is performed.
