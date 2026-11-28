param(
  [string]$Exe = 'src-tauri/target/release/nabbit.exe',
  [string]$Prefix = 'v71-recovery',
  [string]$OutputDir = 'progress/v2/M12'
)
$ErrorActionPreference = 'Stop'
if ([Threading.Thread]::CurrentThread.GetApartmentState() -ne 'MTA') {
  throw 'Run this UI Automation smoke with pwsh -NoProfile -MTA -File scripts/windows-island-recovery-smoke.ps1.'
}
if ($Prefix -notmatch '^[a-z0-9-]+$') { throw 'Invalid evidence prefix' }
$root = Split-Path -Parent $PSScriptRoot
$exePath = (Resolve-Path -LiteralPath (Join-Path $root $Exe)).Path
if (Get-Process -Name nabbit -ErrorAction SilentlyContinue) { throw 'Existing Nabbit processes are left untouched.' }
$folder = Join-Path $root $OutputDir
$null = New-Item -ItemType Directory -Force -Path $folder
$reportPath = Join-Path $folder "$Prefix-checks.json"
if (Test-Path -LiteralPath $reportPath) { throw 'Evidence already exists; use a fresh prefix.' }
$trial = Join-Path $root ('.tools/island-recovery-' + [guid]::NewGuid())
$null = New-Item -ItemType Directory -Path $trial
$names = @('NABBIT_APP_DATA_DIR', 'NABBIT_ISLAND_ACCEPTANCE', 'NABBIT_ISLAND_LAYOUT', 'NABBIT_ACCEPTANCE_COMMAND_DIR', 'NABBIT_ACCEPTANCE_CURSOR', 'NABBIT_ISLAND_SPIKE', 'WEBVIEW2_USER_DATA_FOLDER', 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS')
$original = @{}
foreach ($name in $names) { $original[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
# Passive UI Automation reads run in this external process, never Nabbit's UI
# thread. HWND ownership is checked before and after every read.
$desktopRuntime = Get-ChildItem 'C:/Program Files/dotnet/shared/Microsoft.WindowsDesktop.App' -Directory |
  Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
if (-not $desktopRuntime) { throw 'Windows Desktop UI Automation assemblies are unavailable.' }
Add-Type -Path (Join-Path $desktopRuntime.FullName 'UIAutomationTypes.dll')
Add-Type -Path (Join-Path $desktopRuntime.FullName 'UIAutomationClient.dll')
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;
public static class RecoveryWindowProbe {
  public delegate bool EnumCallback(IntPtr hwnd, IntPtr arg);
  [StructLayout(LayoutKind.Sequential)] struct Message { public IntPtr Hwnd; public uint Id; public UIntPtr W; public IntPtr L; public uint Time; public int X,Y; public uint Private; }
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] public static extern IntPtr Flags(IntPtr hwnd, int index);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint command);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumCallback callback, IntPtr arg);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder text, int size);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern uint RegisterWindowMessage(string name);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, UIntPtr w, IntPtr l, uint flags, uint timeout, out UIntPtr result);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr CreateWindowEx(uint ex, string cls, string title, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int show);
  [DllImport("user32.dll")] static extern int GetMessage(out Message message, IntPtr hwnd, uint min, uint max);
  [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref Message message);
  [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
  public static uint Owner(IntPtr hwnd) { uint pid; GetWindowThreadProcessId(hwnd, out pid); return pid; }
  public static IntPtr FindTray(uint pid) {
    IntPtr found=IntPtr.Zero;
    EnumWindows((hwnd,arg)=>{ if(Owner(hwnd)!=pid) return true; var name=new StringBuilder(128); GetClassName(hwnd,name,128); if(name.ToString()=="tray_icon_app") {found=hwnd;return false;} return true; },IntPtr.Zero);
    return found;
  }
  public static void RestartOwnedTray(IntPtr hwnd, uint pid) {
    if(Owner(hwnd)!=pid) throw new Exception("Tray owner changed");
    uint msg=RegisterWindowMessage("TaskbarCreated"); UIntPtr result;
    if(msg==0 || SendMessageTimeout(hwnd,msg,UIntPtr.Zero,IntPtr.Zero,2,3000,out result)==IntPtr.Zero) throw new Exception("Owned tray notification failed");
    if(Owner(hwnd)!=pid) throw new Exception("Tray owner changed");
  }
  static IntPtr helper; static Thread helperThread;
  public static void StartTopmost() {
    var ready=new ManualResetEvent(false);
    helperThread=new Thread(()=>{
      helper=CreateWindowEx(0x08000088,"STATIC","Nabbit owned topmost fixture",0x90000000,800,0,320,70,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero);
      if(helper!=IntPtr.Zero) ShowWindow(helper,4);
      ready.Set(); Message m;
      while(helper!=IntPtr.Zero && GetMessage(out m,IntPtr.Zero,0,0)>0) { if(m.Id==0x8001){DestroyWindow(helper);helper=IntPtr.Zero;break;} DispatchMessage(ref m); }
    });
    helperThread.IsBackground=true; helperThread.Start();
    if(!ready.WaitOne(3000)||helper==IntPtr.Zero) throw new Exception("Owned topmost fixture failed");
  }
  public static void StopTopmost() { if(helper!=IntPtr.Zero) PostMessage(helper,0x8001,IntPtr.Zero,IntPtr.Zero); if(helperThread!=null&&!helperThread.Join(3000)) throw new Exception("Owned topmost fixture did not close"); }
  public static bool AboveHelper(IntPtr hwnd) { for(int i=0;i<4096;i++){hwnd=GetWindow(hwnd,2);if(hwnd==IntPtr.Zero)return false;if(hwnd==helper)return true;}return false; }
}
'@
function Assert($condition, [string]$message) { if (-not $condition) { throw $message } }
function WriteJson($path, $value) { [IO.File]::WriteAllText($path, ($value | ConvertTo-Json -Depth 50), [Text.UTF8Encoding]::new($false)) }
function Command($fields = @{}) {
  $id = [guid]::NewGuid().ToString(); $request = @{ id = $id }
  foreach ($key in $fields.Keys) { $request[$key] = $fields[$key] }
  $path = Join-Path $env:NABBIT_ACCEPTANCE_COMMAND_DIR 'island-request.json'
  WriteJson "$path.tmp" $request; Move-Item -LiteralPath "$path.tmp" -Destination $path -Force
  for ($i = 0; $i -lt 200; $i++) {
    $response = $null
    try { $response = Get-Content -LiteralPath (Join-Path $env:NABBIT_ACCEPTANCE_COMMAND_DIR 'island-response.json') -Raw -ErrorAction Stop | ConvertFrom-Json } catch {}
    if ($response -and $response.id -eq $id) {
      Assert (-not $response.error) "Command failed: $($response.error)"
      Assert (-not $response.snapshot.lastError) "Native manager failed: $($response.snapshot.lastError)"
      Assert (-not $response.snapshot.recoveryError) "Recovery failed: $($response.snapshot.recoveryError)"
      $script:lastResponse = $response
      return $response
    }
    if ($appProcess.HasExited) { throw "App exited; logs: $trial" }
    Start-Sleep -Milliseconds 100
  }
  throw "Command timeout; logs: $trial"
}
function WaitSnapshot([scriptblock]$condition, [string]$message) {
  for ($i = 0; $i -lt 120; $i++) {
    $response = Command
    if (& $condition $response.snapshot) { return $response }
    Start-Sleep -Milliseconds 50
  }
  throw "Timeout: $message; logs: $trial"
}
function Cursor([double]$x, [double]$y, [bool]$down = $false) {
  $path = $env:NABBIT_ACCEPTANCE_CURSOR
  WriteJson "$path.tmp" @{ x = $x; y = $y; leftDown = $down }
  Move-Item -LiteralPath "$path.tmp" -Destination $path -Force
}
function Name($snapshot, [string]$expected) {
  $handle = [IntPtr][long]$snapshot.hosts[0].hwnd
  Assert ([RecoveryWindowProbe]::Owner($handle) -eq $appProcess.Id) 'UIA HWND is not owned'
  $element = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
  $actual = $element.Current.Name
  Assert ([RecoveryWindowProbe]::Owner($handle) -eq $appProcess.Id) 'UIA HWND owner changed'
  Assert ($element.Current.ProcessId -eq $appProcess.Id) 'UIA element belongs to another process'
  Assert ($actual -eq $snapshot.accessibilityNames.island) 'UIA name differs from current native name'
  Assert ($actual.Contains($expected)) "UIA name lacks expected text: $actual"
  return @{ name = $actual; processId = $element.Current.ProcessId; nativeHandle = $element.Current.NativeWindowHandle; expected = $expected }
}
function Record([string]$case, $response, $uia = $null) {
  Assert ($response.snapshot.inputWatcher.ownForegroundEvents -eq 0) 'Nabbit took foreground focus'
  $current = [RecoveryWindowProbe]::GetForegroundWindow()
  Assert ([RecoveryWindowProbe]::Owner($current) -ne $appProcess.Id) 'Nabbit owns foreground focus'
  $script:records += @{ case = $case; snapshot = $response.snapshot; media = $response.mediaFixture; privacy = $response.privacyFixture; trayRect = $response.trayRect; tooltipNames = $response.tooltipNames; uia = $uia }
}
function Capture([string]$state) {
  $stem = "$Prefix-$state"
  $response = Command @{ capture = @{ label = 'island'; stem = $stem } }
  $destination = Join-Path $folder "$stem.png"
  $encoded = & python (Join-Path $root 'scripts/encode-island-surface.py') (Join-Path $env:NABBIT_ACCEPTANCE_COMMAND_DIR "$stem.bgra") $response.result.width $response.result.height $destination
  Assert ($LASTEXITCODE -eq 0) 'Owned native PNG encoding failed'
  $script:captures += @{ file = "$stem.png"; sha256 = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant(); dimensions = ($encoded | ConvertFrom-Json) }
}
function Hidden([string]$case) {
  $r = WaitSnapshot { param($s) $s.visibility[0].opacity -eq 0 -and $s.surfaces.island.state -eq 'hidden' -and $s.webviews -eq 0 -and -not $s.input[0].interactive } $case
  Assert (([RecoveryWindowProbe]::Flags([IntPtr][long]$r.snapshot.hosts[0].hwnd, -20).ToInt64() -band 0x20) -ne 0) 'Hidden host intercepts input'
  Assert ($r.tooltipNames.island -eq 'Nabbit island. Hidden') 'Hidden tooltip retained private activity text'
  Record $case $r (Name $r.snapshot 'Nabbit island. Hidden')
  return $r
}
$appProcess = $null; $records = @(); $captures = @(); $failure = $null
try {
  $env:NABBIT_APP_DATA_DIR = Join-Path $trial 'app-data'
  $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $trial 'webview'
  $env:NABBIT_ACCEPTANCE_COMMAND_DIR = Join-Path $trial 'control'
  $null = New-Item -ItemType Directory -Path $env:NABBIT_ACCEPTANCE_COMMAND_DIR
  $env:NABBIT_ISLAND_ACCEPTANCE = '1'
  Remove-Item Env:NABBIT_ISLAND_SPIKE -ErrorAction SilentlyContinue
  $env:NABBIT_ISLAND_LAYOUT = Join-Path $trial 'layout.json'
  WriteJson $env:NABBIT_ISLAND_LAYOUT @{ monitors = @(@{ id = 'primary'; name = 'Owned primary'; primary = $true; bounds = @{ x = 0; y = 0; width = 1920; height = 1080 }; workArea = @{ x = 0; y = 0; width = 1920; height = 1032 }; scaleFactor = 1 }); cursor = @{ x = 120; y = 400 } }
  $env:NABBIT_ACCEPTANCE_CURSOR = Join-Path $trial 'cursor.json'
  WriteJson $env:NABBIT_ACCEPTANCE_CURSOR @{ x = 1500; y = 700; leftDown = $false }
  & python (Join-Path $root 'spikes/island/seed_acceptance.py') $env:NABBIT_APP_DATA_DIR
  Assert ($LASTEXITCODE -eq 0) 'Fixture seeding failed'
  & python -c 'import sqlite3,json,sys; c=sqlite3.connect(sys.argv[1]); s=json.loads(c.execute("SELECT value FROM settings WHERE key=?",("app_settings",)).fetchone()[0]); s["islandActivity"]={"showAlertsOverFullscreen":True}; c.execute("UPDATE settings SET value=? WHERE key=?",(json.dumps(s),"app_settings")); c.commit()' (Join-Path $env:NABBIT_APP_DATA_DIR 'nabbit.sqlite3')
  Assert ($LASTEXITCODE -eq 0) 'Alert preference seeding failed'
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = ''
  $appProcess = Start-Process -FilePath $exePath -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardError (Join-Path $trial 'stderr.log') -PassThru
  $r = WaitSnapshot { param($s) $s.accessibilityNames.island -eq 'Nabbit island. Idle' } 'idle name'
  Assert ($r.snapshot.sessionNotificationsRegistered) "Session notifications unavailable: $($r.snapshot.sessionNotificationError)"
  Assert $r.snapshot.activity.preferences.showAlertsOverFullscreen 'Alert preference fixture was not applied'
  Assert ($r.snapshot.webviews -eq 0) 'Idle allocated a WebView'
  Record 'idle-uia' $r (Name $r.snapshot 'Nabbit island. Idle')
  $title = 'Long owned download title — العربية ✨ ' + ('full title ' * 12)
  $null = Command @{ activity = @(@{ kind = 'downloadProgress'; jobId = 'owned'; title = $title; percent = 62; speed = $null; eta = $null }) }
  $r = WaitSnapshot { param($s) $s.accessibilityNames.island -like '*62%' } 'download name'
  Assert ($r.tooltipNames.island.Contains($title.Trim())) 'Native tooltip lost the full download title'
  Record 'full-download-title-uia' $r (Name $r.snapshot $title.Trim())
  Start-Sleep -Milliseconds 500; Capture 'download'
  $longTitle = 'Owned full tooltip — বাংলা العربية ✨ ' + ('full original title ' * 400)
  $expectedTooltip = 'Nabbit island. Downloading ' + $longTitle.Trim() + ' ending one, 62%'
  $null = Command @{ activity = @(@{ kind = 'downloadProgress'; jobId = 'owned'; title = ($longTitle + 'ending one'); percent = 62; speed = $null; eta = $null }) }
  for ($i = 0; $i -lt 120; $i++) { $r = Command; if ($r.tooltipNames.island -eq $expectedTooltip) { break }; Start-Sleep -Milliseconds 50 }
  Assert ($r.tooltipNames.island -eq $expectedTooltip) 'Common-control tooltip truncated a title beyond 4096 characters'
  $boundedName = $r.snapshot.accessibilityNames.island
  Assert ($boundedName.Length -lt $longTitle.Length) 'UIA name fixture did not exercise the separate bounded name'
  Record 'full-tooltip-beyond-uia-name-bound' $r (Name $r.snapshot 'Owned full tooltip')
  $expectedTooltip = $expectedTooltip.Replace('ending one, 62%', 'ending two, 62%')
  $null = Command @{ activity = @(@{ kind = 'downloadProgress'; jobId = 'owned'; title = ($longTitle + 'ending two'); percent = 62; speed = $null; eta = $null }) }
  for ($i = 0; $i -lt 120; $i++) { $r = Command; if ($r.tooltipNames.island -eq $expectedTooltip) { break }; Start-Sleep -Milliseconds 50 }
  Assert ($r.tooltipNames.island -eq $expectedTooltip) 'Unchanged bounded name prevented tooltip tail replacement'
  Assert ($r.snapshot.accessibilityNames.island -eq $boundedName) 'Fixture changed the bounded UIA prefix'
  Record 'tooltip-tail-update-with-unchanged-uia-name' $r (Name $r.snapshot 'Owned full tooltip')
  $null = Command @{ activity = @(@{ kind = 'dismissed'; id = $r.snapshot.activity.views[0].primary.id }) }
  $media = @{ kind = 'mediaChanged'; sessionId = 'owned-media'; title = 'Owned title one'; artist = 'Owned artist'; playing = $true; timeline = $null; art = $null }
  $null = Command @{ activity = @($media) }
  $r = WaitSnapshot { param($s) $s.accessibilityNames.island -like '*Owned title one*' } 'media name'
  Start-Sleep -Milliseconds 500; $r = Command
  $commits = $r.snapshot.hosts[0].commits
  Record 'media-uia' $r (Name $r.snapshot 'Playing: Owned title one, Owned artist')
  $media.title = 'Owned title two, unchanged artwork'
  $null = Command @{ activity = @($media) }
  $r = WaitSnapshot { param($s) $s.accessibilityNames.island -like '*Owned title two*' } 'changed media name'
  Assert ($r.snapshot.hosts[0].commits -eq $commits) 'Metadata-only name change repainted the compact scene'
  Record 'media-metadata-without-repaint' $r (Name $r.snapshot $media.title)
  Capture 'media'
  $null = Command @{ surface = @{ label = 'island'; state = 'expanded' } }
  $r = WaitSnapshot { param($s) $s.surfaces.island.webOwner -and $s.surfaces.island.state -eq 'expanded' } 'expanded owner'
  $webHandle = [IntPtr][long]$r.snapshot.surfaces.island.webHwnd
  Record 'expanded-before-lock' $r
  Cursor 960 20 $true
  $null = WaitSnapshot { param($s) $s.input[0].interactive } 'injected cursor inside the expanded hit target'
  $null = Command @{ systemEvent = 'sessionDisconnected'; activity = @(@{ kind = 'timerEnded'; id = 'owned-alert' }) }
  $locked = Hidden 'lock-overrides-fullscreen-alerts'
  Assert ($locked.snapshot.activity.views[0].primary.alert -and $locked.snapshot.activity.views[0].gate -eq 'visible') 'Fixture did not exercise an alert permitted over fullscreen'
  Assert (-not [RecoveryWindowProbe]::IsWindow($webHandle)) 'Lock retained the expanded HWND'
  $null = Command @{ surface = @{ label = 'island'; state = 'expanded' }; wake = 'island'; toggleKeyboard = $true }
  $null = Hidden 'inactive-session-rejects-explicit-wake'
  $null = Command @{ systemEvent = 'sessionConnected' }
  $r = WaitSnapshot { param($s) $s.recovery.interactive -and $s.surfaces.island.state -ne 'hidden' -and $s.webviews -eq 0 } 'unlock compact'
  Record 'unlock-does-not-reopen-webview' $r
  $beforeMedia = @($r.mediaFixture.audit.lifecycle).Count; $beforePrivacy = $r.privacyFixture.audit.resumes
  $null = Command @{ systemEvent = 'suspend' }; $null = Hidden 'suspend-hides-and-cancels-input'
  $automatic = Command @{ systemEvent = 'resumeAutomatic' }
  $user = Command @{ systemEvent = 'resumeUser' }
  Assert ($user.snapshot.recovery.resumes -eq $automatic.snapshot.recovery.resumes) 'Automatic/user resume was counted twice'
  Assert (@($user.mediaFixture.audit.lifecycle).Count -eq $beforeMedia + 2) 'Media subscription was not replaced exactly once'
  Assert ($user.privacyFixture.audit.resumes -eq $beforePrivacy + 1) 'Privacy provider was not resumed exactly once'
  Assert ($user.snapshot.webviews -eq 0) 'Resume opened a popup'
  Record 'resume-pair-replaces-providers-once' $user
  $before = $user.snapshot.topmostReassertions; $handle = $user.snapshot.hosts[0].hwnd
  [RecoveryWindowProbe]::StartTopmost()
  try {
    $r = Command @{ systemEvent = 'explorerRestarted' }
    Assert ($r.snapshot.hosts[0].hwnd -eq $handle) 'Shell recovery unnecessarily replaced the native host'
    Assert ($r.snapshot.topmostReassertions -eq $before + 1) 'Unchanged geometry skipped topmost recovery'
    Assert (([RecoveryWindowProbe]::Flags([IntPtr][long]$handle, -20).ToInt64() -band 8) -eq 8) 'Host lost topmost style'
    Assert ([RecoveryWindowProbe]::AboveHelper([IntPtr][long]$handle)) 'Recovered island stayed below the owned topmost fixture'
    Record 'shell-recovery-with-owned-topmost-window' $r
    $tray = [RecoveryWindowProbe]::FindTray([uint32]$appProcess.Id)
    Assert ($tray -ne [IntPtr]::Zero) 'Owned tray window missing'
    [RecoveryWindowProbe]::RestartOwnedTray($tray, [uint32]$appProcess.Id)
    $r = Command
    Assert ($null -ne $r.trayRect) 'Owned tray icon was not registered after TaskbarCreated'
    Record 'owned-tray-taskbar-created-handler' $r
  } finally { [RecoveryWindowProbe]::StopTopmost() }
  $r = Command @{ systemEvent = 'clockChanged' }
  Record 'clock-change-wakes-existing-services' $r
} catch { $failure = $_.ToString(); throw }
finally {
  if ($appProcess -and -not $appProcess.HasExited) { Stop-Process -Id $appProcess.Id -Force; $appProcess.WaitForExit() }
  foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $original[$name], 'Process') }
  $report = @{ records = $records; captures = $captures; failure = $failure; passed = ($null -eq $failure); uiAutomationApartment = 'MTA'; appStderrSource = (Join-Path $trial 'stderr.log'); executableSha256 = (Get-FileHash -LiteralPath $exePath -Algorithm SHA256).Hash.ToLowerInvariant(); scope = 'Owned process HWNDs only; passive UIA Name reads; direct owned control/tray notifications; no broadcast, real session change, Explorer restart, global input, hosted account or display change.' }
  if ($failure) { $report.failedResponse = $script:lastResponse }
  [IO.File]::WriteAllText($reportPath, ($report | ConvertTo-Json -Depth 80), [Text.UTF8Encoding]::new($false))
}
Write-Output "Passed $($records.Count) owned recovery and UI Automation checks."
