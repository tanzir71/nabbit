param([string]$Exe = 'src-tauri/target/release/nabbit.exe', [string]$Prefix = 'v71-download-edges', [string]$OutputDir = 'progress/v2/M12')
$ErrorActionPreference = 'Stop'
if ($Prefix -notmatch '^[a-z0-9-]+$') { throw 'Invalid evidence prefix' }
$root = Split-Path -Parent $PSScriptRoot
$exePath = (Resolve-Path -LiteralPath (Join-Path $root $Exe)).Path
if (Get-Process -Name nabbit -ErrorAction SilentlyContinue) { throw 'An existing Nabbit process is left untouched.' }
$folder = Join-Path $root $OutputDir; $null = New-Item -ItemType Directory -Force -Path $folder
$reportPath = Join-Path $folder "$Prefix-checks.json"
if (Test-Path -LiteralPath $reportPath) { throw 'Use a fresh evidence prefix.' }
$trial = Join-Path $root ('.tools/download-edges-' + [guid]::NewGuid())
$control = Join-Path $trial 'control'; $null = New-Item -ItemType Directory -Path $control
$names = @('NABBIT_APP_DATA_DIR', 'NABBIT_ACCEPTANCE_COMMAND_DIR', 'NABBIT_ACCEPTANCE_FAKE_DOWNLOAD', 'NABBIT_DOWNLOAD_ACCEPTANCE', 'NABBIT_ACCEPTANCE_CLIPBOARD_PROVIDER', 'NABBIT_ACCEPTANCE_DOWNLOAD_FIXTURE', 'NABBIT_ACCEPTANCE_FAKE_DOWNLOAD_DELAY_MS', 'NABBIT_ISLAND_SPIKE', 'NABBIT_ISLAND_ACCEPTANCE', 'NABBIT_ISLAND_LAYOUT', 'NABBIT_ACCEPTANCE_CURSOR', 'WEBVIEW2_USER_DATA_FOLDER', 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS')
$original = @{}; foreach ($name in $names) { $original[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
function Assert($value, [string]$message) { if (-not $value) { throw $message } }
function WriteJson($path, $value) { [IO.File]::WriteAllText($path, ($value | ConvertTo-Json -Depth 50), [Text.UTF8Encoding]::new($false)) }
function Rpc($operation, [bool]$allowError = $false) {
  $id = [guid]::NewGuid().ToString(); $path = Join-Path $control 'downloads-request.json'
  WriteJson "$path.tmp" @{ id = $id; operation = $operation }; Move-Item -LiteralPath "$path.tmp" -Destination $path -Force
  for ($i = 0; $i -lt 200; $i++) {
    $response = $null
    try { $response = Get-Content -LiteralPath (Join-Path $control 'downloads-response.json') -Raw -ErrorAction Stop | ConvertFrom-Json } catch {}
    if ($response -and $response.id -eq $id) {
      $script:lastResponse = $response
      if ($allowError) { return $response }
      Assert (-not $response.error) "Download command failed: $($response.error)"
      return $response.result
    }
    if ($appProcess.HasExited) { throw "Owned app exited; logs: $trial" }
    Start-Sleep -Milliseconds 100
  }
  throw "Download command timed out; logs: $trial"
}
function Snapshot { Rpc @{ kind = 'snapshot' } }
function WaitState([scriptblock]$predicate, [string]$label) {
  for ($i = 0; $i -lt 150; $i++) { $state = Snapshot; if (& $predicate $state) { return $state }; Start-Sleep -Milliseconds 50 }
  throw "Timeout: $label; logs: $trial"
}
function Record([string]$case, $state) { $script:checks += @{ case = $case; state = $state } }
function StopOwned {
  if ($appProcess -and -not $appProcess.HasExited) { Stop-Process -Id $appProcess.Id -Force; $appProcess.WaitForExit() }
  $script:appProcess = $null
}
function Launch([string]$attempt) {
  $stderr = Join-Path $trial "$attempt-stderr.log"; $script:appLogs += $stderr
  $script:appProcess = Start-Process -FilePath $exePath -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardError $stderr -PassThru
  $null = Snapshot
}
$appProcess = $null; $checks = @(); $appLogs = @(); $failure = $null
$url = 'https://www.youtube.com/watch?v=edge_duplicate'
$diskUrl = 'https://www.youtube.com/watch?v=edge_disk'
$playlist = 'https://www.youtube.com/playlist?list=edge_batch'
$freshUrl = 'https://www.youtube.com/watch?v=edge_fresh'
$options = @{ format = 'mp4'; height = 1080 }
try {
  $env:NABBIT_APP_DATA_DIR = Join-Path $trial 'app-data'
  $env:NABBIT_ACCEPTANCE_COMMAND_DIR = $control
  $env:NABBIT_ACCEPTANCE_FAKE_DOWNLOAD = '1'; $env:NABBIT_DOWNLOAD_ACCEPTANCE = '1'
  $env:NABBIT_ACCEPTANCE_CLIPBOARD_PROVIDER = '1'; $env:NABBIT_ACCEPTANCE_FAKE_DOWNLOAD_DELAY_MS = '60'
  $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $trial 'webview'; $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = ''
  $env:NABBIT_ISLAND_ACCEPTANCE = '1'; Remove-Item Env:NABBIT_ISLAND_SPIKE -ErrorAction SilentlyContinue
  $env:NABBIT_ISLAND_LAYOUT = Join-Path $trial 'layout.json'; WriteJson $env:NABBIT_ISLAND_LAYOUT @{ monitors = @(); cursor = @{ x = -1000; y = 1000 } }
  $env:NABBIT_ACCEPTANCE_CURSOR = Join-Path $trial 'cursor.json'; WriteJson $env:NABBIT_ACCEPTANCE_CURSOR @{ x = -1000; y = 1000; leftDown = $false }
  $env:NABBIT_ACCEPTANCE_DOWNLOAD_FIXTURE = Join-Path $trial 'fixture.json'
  $base = @{ url = $url; normalizedUrl = $url; title = 'Owned duplicate fixture'; thumbnail = $null; channel = 'Fixture'; duration = 30; isPlaylist = $false; playlistCount = $null; extractor = 'acceptance'; qualities = @(); details = @{ chapters = @(); thumbnails = @(); entries = @(); truncated = $false }; livePending = $false }
  $metadata = @{}; $metadata[$url] = $base
  $disk = $base.Clone(); $disk.url = $diskUrl; $disk.normalizedUrl = $diskUrl; $disk.title = 'Owned disk-full fixture'; $metadata[$diskUrl] = $disk
  $list = $base.Clone(); $list.url = $playlist; $list.normalizedUrl = $playlist; $list.isPlaylist = $true; $list.playlistCount = 2
  $list.details = @{ chapters = @(); thumbnails = @(); truncated = $false; entries = @(@{ index = 1; url = $freshUrl; title = 'Fresh batch item'; duration = 30; thumbnail = $null; qualities = @() }, @{ index = 2; url = $url; title = 'Duplicate batch item'; duration = 30; thumbnail = $null; qualities = @() }) }; $metadata[$playlist] = $list
  $fixture = @{ metadata = $metadata; failures = @{ $diskUrl = @('ERROR: [Errno 28] No space left on device') }; holdAt62 = @($url); onlineUrls = @() }
  WriteJson $env:NABBIT_ACCEPTANCE_DOWNLOAD_FIXTURE $fixture
  & python (Join-Path $root 'spikes/island/seed_acceptance.py') $env:NABBIT_APP_DATA_DIR
  Assert ($LASTEXITCODE -eq 0) 'Owned database seeding failed'
  & python -c 'import sqlite3,json,sys; c=sqlite3.connect(sys.argv[1]); s=json.loads(c.execute("SELECT value FROM settings WHERE key=?",("app_settings",)).fetchone()[0]); s["island"]={"enabled":False}; c.execute("UPDATE settings SET value=? WHERE key=?",(json.dumps(s),"app_settings")); c.commit()' (Join-Path $env:NABBIT_APP_DATA_DIR 'nabbit.sqlite3')
  Assert ($LASTEXITCODE -eq 0) 'Owned island preference seeding failed'
  Launch 'initial'
  $null = Rpc @{ kind = 'settings'; patch = @{ outputDir = (Join-Path $trial 'downloads'); maxConcurrentDownloads = 1; engineAutoUpdate = $false; revealAfterDownload = $false; showDetectNotification = $false } }
  $null = Rpc @{ kind = 'capture'; url = $url }
  $state = Snapshot; Assert (@($state.jobs).Count -eq 0) 'Passive capture enqueued a download'; Record 'capture-only-stages' $state
  $first = Rpc @{ kind = 'start'; request = @{ url = $url; options = $options; cookiesFromBrowser = 'chrome' } }
  $state = WaitState { param($s) @($s.jobs | Where-Object { $_.id -eq $first.id -and $_.progress -eq 62 }).Count -eq 1 } 'held running job'
  Record 'running-explicit-download' $state
  $rejected = Rpc @{ kind = 'start'; request = @{ url = 'https://youtu.be/edge_duplicate?t=44'; options = $options; rememberForSite = $true } } $true
  Assert ($rejected.error -like '*already in the queue*') 'Duplicate alias was accepted'
  $state = Snapshot; Assert (@($state.jobs).Count -eq 1 -and $state.queue.activeWorkers -eq 1 -and @($state.queue.queuedIds).Count -eq 0) 'Duplicate created extra work'; Record 'duplicate-alias-does-not-create-work' $state
  $second = Rpc @{ kind = 'start'; request = @{ url = $url; options = @{ format = 'mp4'; height = 720 }; rememberForSite = $true } }
  $state = Snapshot; Assert (@($state.jobs).Count -eq 2 -and @($state.queue.queuedIds).Count -eq 1) 'Distinct options were not queued'; Record 'different-options-are-explicit-work' $state
  $null = Rpc @{ kind = 'capture'; url = $playlist }
  $rejected = Rpc @{ kind = 'playlist'; request = @{ url = $playlist; options = @{ format = 'mp4'; height = 720 }; rememberForSite = $true }; indices = @(1, 2) } $true
  Assert ($rejected.error -like '*already in the queue*') 'Conflicting playlist batch was accepted'
  $state = Snapshot; Assert (@($state.jobs).Count -eq 2 -and @($state.jobs | Where-Object { $_.url -eq $freshUrl }).Count -eq 0) 'A rejected batch was partially inserted'; Record 'playlist-batch-rolls-back' $state
  $null = Rpc @{ kind = 'control'; id = $first.id; action = 'cancel' }
  $null = Rpc @{ kind = 'control'; id = $second.id; action = 'cancel' }
  $state = WaitState { param($s) $s.queue.activeWorkers -eq 0 -and @($s.queue.queuedIds).Count -eq 0 } 'cancelled queue drains'
  Record 'cancelled-jobs-release-workers' $state
  [IO.File]::WriteAllText((Join-Path $control 'release-downloads'), 'owned fixture')
  $again = Rpc @{ kind = 'start'; request = @{ url = $url; options = $options } }
  $state = WaitState { param($s) @($s.jobs | Where-Object { $_.id -eq $again.id -and $_.status -eq 'completed' }).Count -eq 1 } 'new explicit terminal retry'
  Record 'terminal-history-allows-new-explicit-download' $state
  $diskJob = Rpc @{ kind = 'start'; request = @{ url = $diskUrl; options = $options } }
  $state = WaitState { param($s) @($s.jobs | Where-Object { $_.id -eq $diskJob.id -and $_.status -eq 'failed' }).Count -eq 1 -and $s.queue.activeWorkers -eq 0 } 'injected disk failure'
  $failed = @($state.jobs | Where-Object { $_.id -eq $diskJob.id })[0]
  Assert ($failed.failure.kind -eq 'Disk' -and $failed.progress -eq 40 -and $failed.error -like '*No space left*') 'Disk error/progress mapping was lost'
  Record 'disk-full-preserves-failed-progress' $state
  StopOwned
  $fixture.failures[$diskUrl] = @(); WriteJson $env:NABBIT_ACCEPTANCE_DOWNLOAD_FIXTURE $fixture
  Launch 'restart'
  $state = Snapshot; $restored = @($state.jobs | Where-Object { $_.id -eq $diskJob.id })[0]
  Assert ($restored.status -eq 'failed' -and $restored.progress -eq 40 -and $restored.failure.kind -eq 'Disk') 'Restart lost failed job state'
  Assert ($restored.options.outputDir -eq $failed.options.outputDir) 'Restart lost frozen options'; Record 'disk-full-survives-restart' $state
  $recoveryOptions = $restored.options | ConvertTo-Json -Depth 10 | ConvertFrom-Json -AsHashtable
  $recoveryOptions.outputDir = Join-Path $trial 'recovered-output'
  $null = Rpc @{ kind = 'recover'; id = $diskJob.id; recovery = @{ kind = 'options'; options = $recoveryOptions; browser = $null } }
  $state = WaitState { param($s) @($s.jobs | Where-Object { $_.id -eq $diskJob.id -and $_.status -eq 'completed' }).Count -eq 1 -and $s.queue.activeWorkers -eq 0 } 'explicit disk recovery'
  $done = @($state.jobs | Where-Object { $_.id -eq $diskJob.id })[0]
  Assert ($done.progress -eq 100 -and -not $done.error -and -not $done.failure) 'Recovery left a stale failure'
  Assert (Test-Path -LiteralPath $done.outputPath -PathType Leaf) 'Recovery output is missing'
  Assert (@($state.jobs).Count -eq 4 -and @($state.queue.queuedIds).Count -eq 0) 'Recovery duplicated jobs or retained queued work'
  Record 'explicit-folder-recovery-completes-existing-job' $state
} catch { $failure = $_.ToString(); throw }
finally {
  StopOwned
  foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $original[$name], 'Process') }
  $report = @{ passed = ($null -eq $failure); failure = $failure; checks = $checks; appLogs = $appLogs; executableSha256 = (Get-FileHash -LiteralPath $exePath -Algorithm SHA256).Hash.ToLowerInvariant(); scope = 'Owned disposable app/SQLite, typed acceptance file RPC, fake metadata/process-result provider and injected cursor/clipboard only; explicit starts; no real profile, system clipboard, global input, public download, protocol registration, real disk-full condition, installer or signing.' }
  if ($failure) { $report.lastResponse = $script:lastResponse }
  [IO.File]::WriteAllText($reportPath, ($report | ConvertTo-Json -Depth 70), [Text.UTF8Encoding]::new($false))
}
Write-Output "Passed $($checks.Count) owned download edge checks."
