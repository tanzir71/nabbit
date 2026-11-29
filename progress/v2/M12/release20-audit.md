# Windows release 2.0.0

The user explicitly authorized the first Windows v2 release and the landing's
Download for Windows switch after M12. The release/tag prohibition is overridden
for this publication; direct main, skip-ci, local unsigned builds and no
repository workflow invocation remain. The release tag is `2.0.0`, without a
leading `v`, so it does not match the existing Release workflow's `v*` filter.

Version metadata changes from 0.1.0 to 2.0.0 in npm, Cargo and Tauri. Exact parsed
comparisons prove that dependencies, all 1,148 licence components/texts, engine
pins and production Rust/React code are unchanged. Generated notice input hashes
change with the versioned lockfiles. Snapshot A retained the prebuild frontend
manifest; snapshot B pins the actual fresh build and the same 39 source/resource
inputs and six sidecars. Historical M12 screenshots remain historical.

[Readiness](release20-readiness.json), [frozen inputs](release20-build-inputs-b.json),
[assets](release20-assets.json) and [lossless original logs](release20-quality-logs.json)
identify the current candidate. Fresh gates pass 618 frontend tests, 444 serial
Rust tests with eight existing opt-in ignores, fmt and strict default all-target
Clippy. The interrupted initial Clippy run is retained; its session and all owned
workers were absent before the unfinished check was resumed with a new log.

Both x64 and ARM64 unsigned MSI and NSIS builds pass static inspection: 44 payload
instances, eight unsigned-status reads, exact URI registration, cleanup and all
configured resources. No installer or uninstaller was executed or installed.
The current extracted x64 NSIS app reports ProductVersion 2.0.0 and SHA-256
`6e4793149cebe5e9898a71ec291a491a9df2cfac8c85054873614a6cebb254fe`.

The current app passes 14 Windows smoke cases, 17 native input cases, seven actual
WebView accessibility/keyboard checks plus passive Windows UIA, and five tray
lifecycle cases. An initial accessibility driver rejected the new report prefix
before running its AX tests; its log and four native captures are retained. A new
accepted prefix passes without an application, assertion or threshold change.
Sixteen new PNGs, including that attempt, fully decode below 300,000 bytes.

| Current release trial | Seconds | Raw CPU seconds | Rounded one-core CPU | Mean working set | Peak working set |
|---|---:|---:|---:|---:|---:|
| Cold A | 60.2240428 | 0 | 0.0% | 43,720,061.49 B | 43,765,760 B |
| Warm A | 60.3357701 | 0.015625 | 0.0% | 44,515,328 B | 44,527,616 B |
| Warm B | 60.2673974 | 0 | 0.0% | 44,571,279.36 B | 44,666,880 B |

Raw samples are independently recomputed against the original native V0 mean
45,171,533.344680846-byte and peak 45,436,518.4-byte limits. All pass. No working-set
trimming, relaxed precision, new waiver or other-host performance claim is made.

The upload copies and [SHA256SUMS](release20-SHA256SUMS.txt) are rehashed. The
publication sequence is: exact-index default Gitleaks scan including archives;
skip-ci code commit/push; draft release with all five assets; verify GitHub's
uploaded digests; publish Latest; independently download/hash every public body;
then switch and verify all three landing CTAs. No download state is published
before the actual release exists.

These are unsigned manual-update installers. Windows may show a publisher warning;
automatic updater artifacts are intentionally disabled. Physical ARM64/Windows 10,
installer execution/signing and the earlier M12 platform/motion/menu-pixel limits
remain explicit in PROGRESS. No real clipboard/cursor/global input, user files,
browser profile, hosted Tack/account, signing key or OS settings are used.

Publication and the landing switch are pending at this code-preparation checkpoint.

## Published Windows release and landing readiness

Release [2.0.0](https://github.com/tanzir71/nabbit/releases/tag/2.0.0) is public
and Latest, pinned to `dd4f3469debe092d91547e2d2e7f04d28e8e6302`.
[Publication proof](release20-published.json) verifies all five uploaded digests
and all five anonymously downloaded asset bodies. No repository workflow run,
attempt or timestamp changed after tag/release publication.

[Site readiness](release20-site-readiness.json) and [exact original logs](release20-site-logs.json)
record three Download for Windows links to Latest, released metadata, OG and
README copy, eight repeated layout contexts, 24 default axe scans, eight keyboard
contexts and 24 legacy captures. Transfer size is 405,952/500,000 bytes excluding
fonts. The first attempt exposed a real 121-pixel nav button overflow; its
failed check and clipped captures remain. Text-sized CSS passes unchanged
contrast rules. The old legacy driver also assumed a closed mobile menu was
visible; its failure/captures remain. The resumed driver opens it with the
keyboard and asserts the same visible CTA/navigation, with a stricter 300,000-byte
PNG cap. All new PNGs fully decode below 300,000 bytes. Live Pages proof
is pending the site commit/push. Application inputs remain identical to the
published Windows release; the earlier unsigned/platform limits still apply.

## Live landing verification

[Live proof](release20-site-live.json) verifies site commit `a0458dced9c337e8509a3d6141646a8423b96df9` on main:
all three public Download for Windows buttons target Latest, which resolves to
release 2.0.0; all 74 source asset bodies (including CSS, release metadata and
the social preview) match, the nested custom 404 matches, unsigned status is
visible and all thirteen milestones remain Done. Built-in Pages run
`46248351008` succeeded. Tag and all five uploaded asset digests are
unchanged from the fully downloaded public release proof. Repository workflow
IDs, attempts and timestamps are unchanged; only built-in Pages runs were added.
This append-only proof commit changes no application, landing or verifier input.
