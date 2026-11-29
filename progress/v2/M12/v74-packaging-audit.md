# V7.4 — unsigned Windows packaging

Four unsigned installers have been built and statically inspected. The application source is unchanged from `f138a05`; [frozen inputs](v74-build-inputs-a.json) include 38 source/resource inputs and all six architecture-specific sidecars. No installer has been executed or installed. Fresh runtime checks launch only the extracted x64 application in disposable acceptance profiles.

## Required deliverables

Build unsigned local MSI and NSIS packages for Windows x64 and ARM64, containing native `nabbit.exe`, `yt-dlp.exe`, `ffmpeg.exe` and `deno.exe`, all configured resources, `nabbit://` registration and the existing ownership-checked context cleanup. Build with the base `tauri.conf.json`, which disables updater artifacts and has no certificate or signing command. The signed release overlay and release scripts are not used. Signing variables and configuration overrides are removed only in the child build processes.

ARM64 is required here: the Rust target installed without elevation, and the existing MSVC 14.44.35207 ARM64 libraries and Windows SDK ARM64 libraries are available. The [Tauri Windows guide](https://v2.tauri.app/distribute/windows-installer/) describes this cross-target setup and the x86 NSIS stub used to carry native ARM64 payloads. A 32-bit NSIS installer PE is therefore expected; its application and three sidecars must still be native to the selected target.

## Sidecar integrity and tools

Both target fetches passed the checked-in archive pins. Existing x64 binaries and both ffmpeg binaries were byte-identical to the verified downloads; the missing ARM64 yt-dlp and Deno were added under the ignored binaries directory. PE headers confirm x64 `0x8664` and ARM64 `0xaa64`; no x64 sidecar is substituted in an ARM64 filename. Pins, dependency versions and features remain unchanged.

The first ARM64 build failed because `ring 0.17.14` requires `clang`. LLVM 23.1.6 was obtained as an official portable archive, SHA-256 `7623f582089983c1cb51030cf1996514b19464e5669099571b399e8543770155`, verified against the official GitHub asset digest. [Toolchain provenance](v74-llvm-toolchain-a.json) pins the compiler and version. The archive's 1 GiB Zstandard history exceeded the first extraction limits; those failures remain, and streaming extraction with a bounded decoder succeeded. No tool installer, registry write, elevation, system installation or persistent PATH change was used. The compiler is added only to the child ARM64 build's PATH. The [ring build documentation](https://github.com/briansmith/ring/blob/main/BUILDING.md) describes its Windows ARM64 Clang requirement.

## Static package inspection

`scripts/verify-windows-packages.py` uses Windows Installer query APIs with `MSIDBOPEN_READONLY`, WiX `dark` decompilation/cab extraction, 7-Zip NSIS extraction and read-only Authenticode checks. It never invokes `msiexec`, an installer, an uninstaller, an application or a sidecar. Extracted paths must remain inside an owned directory. Input artifacts are hashed before and after inspection.

All eleven expected payloads are checked in both formats: the app, three sidecars and seven configured privacy/font/ffmpeg/licence resources. Source and extracted hashes, byte counts and PE architectures are compared. MSI summary architecture and product/version, the exact quoted URI command, and the checked uninstall action before `RemoveFiles` are validated. NSIS's generated source must include the configured cleanup hook and the exact quoted executable/URI registration command.

Tauri changes the three-byte bundle tag to `MSI` or `NSS`, then restores the build output's `UNK` tag. The inspector requires one uniquely identified field and exact equality of every other byte across all three files; it does not mask every matching string. The source also contains a separate `NSS` comparison constant, which must remain unchanged. [Tauri's bundler source](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri-bundler/src/bundle.rs) documents the patch. Ten verifier tests reject other-byte corruption, extra tag changes, a different build output, unrecognized tags, path traversal and URI-command argument injection.

Initial inspection A assumed the final build output retained `NSS`; B assumed only the `[#Path]` MSI file reference was valid. Both failures and their exact verifier snapshots are retained. Windows Installer also supports `[!Path]` in registry values, as documented by Microsoft's [Formatted data type](https://learn.microsoft.com/en-us/windows/win32/msi/formatted). The corrected verifier accepts only the two exact quoted forms and rejects a different executable or extra arguments.

## x64 result

The unsigned build produced:

| Format | Bytes | SHA-256 |
|---|---:|---|
| MSI | 146,993,152 | `095cfd92a0e3a7a9be72a745599c7fdedaa42c7f99ed85a564d188616412c11e` |
| NSIS | 112,610,243 | `17ccdce34db499eddaa1c76234fac1c6b55ee2f1eb8d605e442885121e5c3755` |

[Inspection C](v74-x64-audit-c.json) passes all eleven payload identities, architectures, resources, URI registration, checked cleanup, and four `NotSigned` reads (both installers and both app variants). Its MSI template is `x64;0`. No payload was executed during inspection.

The app variants normalize to `5ef1b1bf7cf50ab99b5c924696e8fc2c63b3f14f46896c2235e6ab048e5affd7`. This differs from V7.3's executable. A read-only [PE timestamp equivalence check](v74-x64-runtime-equivalence-a.json) did not establish exact identity with that earlier binary; it changed only an in-memory comparison buffer and modified no file. Fresh runtime measurements therefore use the current extracted NSIS app, SHA-256 `00cf714639ea6749da609cdc6a4e3a70a532f96e2a52a583a4b1813dc33dd610`, rather than claiming the earlier executable's results apply unchanged.

## ARM64 result

The second ARM64 build succeeds with the portable compiler available only to its child process:

| Format | Bytes | SHA-256 |
|---|---:|---|
| MSI | 122,351,616 | `e05272ffd795bf8ef62dbc44670678847d77d524353c47b6f464994846f557ce` |
| NSIS | 91,730,906 | `2cdc66edb5da6edf203d4f1475b232787044a59dd8c75713b6b136015ce2aebf` |

[ARM64 inspection A](v74-arm64-audit-a.json) passes the same eleven-payload, resource, architecture, URI, cleanup and four unsigned-status checks, with MSI template `Arm64;0`. Both installers contain a native ARM64 app and all three native ARM64 sidecars. The x86 NSIS stub is the Tauri toolchain's expected bootstrapper. No ARM64 payload is run on this x64 host.

## Current packaged-app idle checks

| Trial | Sample seconds | CPU seconds | Mean working set, bytes | Peak, bytes |
|---|---:|---:|---:|---:|
| [Cold A](v74-idle-cold-a.json) | 60.26 | 0 | 43,904,414 | 43,950,080 |
| [Warm A](v74-idle-warm-a.json) | 60.32 | 0 | 45,157,291 | 45,166,592 |
| [Fresh warm B](v74-idle-warm-b.json) | 60.36 | 0 | 45,157,866 | 45,191,168 |

Each uses the unchanged native V0.4 reference: mean limit 45,171,533.34 bytes and peak limit 45,436,518.4 bytes. CPU includes the app and descendants and is reported against one core; all three trials measure exactly zero CPU seconds. Warm runs open through owned second-instance IPC, post `WM_CLOSE` only to the verified app window, observe its actual destruction after at least sixty hidden seconds, settle twenty seconds, then measure for at least sixty seconds. The app remains resident with no WebView2 processes and no owned foreground activation. CDP, tracing, command polling, clipboard watching and real cursor input are disabled; no working-set trimming is used.

Warm mean headroom is only about 14 KB; these passing measurements are specific to this host. Cold working set differs from V7.3's separately compiled executable, and no byte-identical runtime claim is made. Earlier V0 frame/motion and physical-platform exclusions remain unchanged. An ARM64 build alone does not establish ARM64 runtime or performance acceptance.

## Quality and evidence

The required frontend verification passes 618 tests in 58 files, type checking, lint, policy checks and the production build; the island entry remains 104,561 / 120,000 gzip bytes. Current formatting, strict default all-target Clippy and serial Rust tests pass (443 tests, eight existing opt-in ignored). Ten package-verifier tests pass. [Initial logs](v74-initial-logs.json), [inspection logs and generated sources](v74-inspection-logs.json), and [quality/runtime logs](v74-quality-logs.json) retain exact originals in deterministic gzip alongside canonical text.

The independent evidence verifier recomputes idle CPU and mean/peak working sets from every raw sample and rechecks package identities, source pins and preserved logs. Its first bookkeeping attempt incorrectly treated the cold trial's null reclamation record as an object; the failure and original verifier snapshot remain. The corrected null handling changes no runtime evidence or threshold. The [acceptance checks](v74-acceptance-checks.json) and [receipt](v74-acceptance.json) bind the completed result. All 5,834 existing M12 PNGs remain unchanged; no UI screenshots are added by this packaging task.

V7.5 documentation/landing/demo and the final M12 Definition of Done remain separate tasks. No task push, PR, tag, release, workflow edit/dispatch, signing or installation occurs here.
