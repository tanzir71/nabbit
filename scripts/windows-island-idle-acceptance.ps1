param([string]$Exe='src-tauri/target/release/nabbit.exe',[string]$Prefix='v27-idle',[ValidatePattern('^M(?:[0-9]|1[0-2])$')][string]$Milestone='M5',[switch]$WarmTray)
$ErrorActionPreference='Stop'
if($Prefix -notmatch '^[a-z0-9-]+$'){throw 'Invalid evidence prefix'}
$root=Split-Path -Parent $PSScriptRoot
$exePath=(Resolve-Path -LiteralPath (Join-Path $root $Exe)).Path
if(Get-Process -Name nabbit -ErrorAction SilentlyContinue){throw 'An existing Nabbit process is left untouched.'}
$output=Join-Path $root "progress/v2/$Milestone/$Prefix.json"
if(Test-Path -LiteralPath $output){throw 'Evidence exists; use another prefix.'}
$referencePath=Join-Path $root 'progress/v2/M1/v04-native-performance.json'
$reference=Get-Content -LiteralPath $referencePath -Raw|ConvertFrom-Json
$referenceMean=[double]$reference.island.workingSetBytes.mean
$referencePeak=[double]$reference.island.workingSetBytes.peak
if($referenceMean -le 0 -or $referencePeak -le 0){throw 'Selected V0 native working-set reference is missing'}
$machine=Get-CimInstance Win32_OperatingSystem -Property Caption,Version,BuildNumber,OSArchitecture
$trial=Join-Path $root ('.tools/island-idle-'+[guid]::NewGuid())
New-Item -ItemType Directory -Path $trial|Out-Null
$names=@('NABBIT_APP_DATA_DIR','NABBIT_ISLAND_ACCEPTANCE','NABBIT_ISLAND_LAYOUT','NABBIT_ACCEPTANCE_COMMAND_DIR','NABBIT_ACCEPTANCE_CURSOR','NABBIT_ACCEPTANCE_CURSOR_STATIC','NABBIT_ISLAND_SPIKE','WEBVIEW2_USER_DATA_FOLDER','WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS')
$original=@{};foreach($name in $names){$original[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public sealed class IdleCpuHandle : IDisposable {
 [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(uint access,bool inherit,int id);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetProcessTimes(IntPtr handle,out long created,out long exited,out long kernel,out long user);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
 readonly IntPtr handle;
 public IdleCpuHandle(int id){handle=OpenProcess(0x1000,false,id);if(handle==IntPtr.Zero)throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());}
 public double CpuSeconds(){long c,e,k,u;if(!GetProcessTimes(handle,out c,out e,out k,out u))throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());return(k+u)/10000000.0;}
 public void Dispose(){CloseHandle(handle);}
}
public static class IdleWindowProbe {
 public delegate bool EnumCallback(IntPtr hwnd,IntPtr param);
 [DllImport("user32.dll")] static extern bool EnumWindows(EnumCallback callback,IntPtr param);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd,StringBuilder text,int count);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd,StringBuilder text,int count);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
 [DllImport("user32.dll",SetLastError=true)] public static extern bool PostMessage(IntPtr hwnd,uint message,IntPtr w,IntPtr l);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
 [DllImport("user32.dll",EntryPoint="GetWindowLongPtrW")] public static extern IntPtr Flags(IntPtr hwnd,int index);
 [DllImport("dwmapi.dll")] static extern int DwmGetCompositionTimingInfo(IntPtr hwnd,IntPtr info);
 [DllImport("kernel32.dll")] static extern IntPtr OpenThread(uint access,bool inherit,uint id);
 [DllImport("kernel32.dll")] static extern int GetThreadDescription(IntPtr thread,out IntPtr text);
 [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
 public static string ThreadName(uint id){var handle=OpenThread(0x800,false,id);if(handle==IntPtr.Zero)return "unavailable";try{IntPtr text;int result=GetThreadDescription(handle,out text);if(result<0)return "unavailable";try{return Marshal.PtrToStringUni(text);}finally{LocalFree(text);}}finally{CloseHandle(handle);}}
 public static IntPtr Find(int id){IntPtr found=IntPtr.Zero;EnumWindows((hwnd,p)=>{uint owner;GetWindowThreadProcessId(hwnd,out owner);if(owner!=id)return true;var text=new StringBuilder(256);GetClassName(hwnd,text,256);if(text.ToString()!="NabbitIslandHost")return true;found=hwnd;return false;},IntPtr.Zero);return found;}
 public static IntPtr FindMain(int id){IntPtr found=IntPtr.Zero;EnumWindows((hwnd,p)=>{uint owner;GetWindowThreadProcessId(hwnd,out owner);if(owner!=id)return true;var text=new StringBuilder(256);GetWindowText(hwnd,text,256);if(text.ToString()!="Nabbit")return true;found=hwnd;return false;},IntPtr.Zero);return found;}
 public static double[] Refresh(){var info=Marshal.AllocHGlobal(292);try{for(int i=0;i<292;i+=4)Marshal.WriteInt32(info,i,0);Marshal.WriteInt32(info,292);int result=DwmGetCompositionTimingInfo(IntPtr.Zero,info);if(result!=0)Marshal.ThrowExceptionForHR(result);uint n=unchecked((uint)Marshal.ReadInt32(info,4)),d=unchecked((uint)Marshal.ReadInt32(info,8));if(n==0||d==0)throw new Exception("No DWM refresh rate");return new[]{(double)n,d,(double)n/d};}finally{Marshal.FreeHGlobal(info);}}
}
'@
function Json($path,$value){[IO.File]::WriteAllText($path,($value|ConvertTo-Json -Depth 30)+"`n",[Text.UTF8Encoding]::new($false))}
$appProcess=$null;$warmProcess=$null;$reclamation=$null;$handles=@{};$initial=@{};$entries=@{};$samples=[Collections.Generic.List[object]]::new()
try{
 $env:NABBIT_APP_DATA_DIR=Join-Path $trial 'app-data';$env:NABBIT_ISLAND_ACCEPTANCE='1';$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $trial 'webview'
 foreach($name in @('NABBIT_ISLAND_SPIKE','NABBIT_ACCEPTANCE_COMMAND_DIR','WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS')){Remove-Item -LiteralPath ("Env:"+$name) -ErrorAction SilentlyContinue}
 $env:NABBIT_ISLAND_LAYOUT=Join-Path $trial 'layout.json';Json $env:NABBIT_ISLAND_LAYOUT @{monitors=@(@{id='primary';name='Idle fixture';primary=$true;bounds=@{x=0;y=0;width=1920;height=1080};workArea=@{x=0;y=0;width=1920;height=1032};scaleFactor=1});cursor=@{x=1000;y=700}}
 $env:NABBIT_ACCEPTANCE_CURSOR=Join-Path $trial 'cursor.json';Json $env:NABBIT_ACCEPTANCE_CURSOR @{x=1000;y=700;leftDown=$false};$env:NABBIT_ACCEPTANCE_CURSOR_STATIC='1'
 & python (Join-Path $root 'spikes/island/seed_acceptance.py') $env:NABBIT_APP_DATA_DIR
 if($LASTEXITCODE -ne 0){throw 'Fixture seeding failed'}
 $appProcess=Start-Process -FilePath $exePath -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardError (Join-Path $trial 'stderr.log') -PassThru
 $hwnd=[IntPtr]::Zero
 for($i=0;$i -lt 150;$i++){$hwnd=[IdleWindowProbe]::Find($appProcess.Id);if($hwnd -ne [IntPtr]::Zero -and [IdleWindowProbe]::IsWindowVisible($hwnd)){break};if($appProcess.HasExited){throw 'App exited during startup'};Start-Sleep -Milliseconds 100}
 if($hwnd -eq [IntPtr]::Zero){throw 'Production island HWND missing'}
 $flags=[IdleWindowProbe]::Flags($hwnd,-20).ToInt64();if(($flags -band 0x08000000) -eq 0){throw 'WS_EX_NOACTIVATE missing'}
 $refresh=[IdleWindowProbe]::Refresh();$dpi=[IdleWindowProbe]::GetDpiForWindow($hwnd)
 if($WarmTray){
  # A second owned instance uses the existing single-instance open path. No
  # acceptance-command polling, CDP, physical input or global hotkey is needed.
  Write-Output 'Warm idle: opening the owned tray through single-instance IPC.'
  $warmProcess=Start-Process -FilePath $exePath -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardError (Join-Path $trial 'second-instance-stderr.log') -PassThru
  if(-not $warmProcess.WaitForExit(15000)){throw 'Owned second instance failed to exit'}
  if($warmProcess.ExitCode -ne 0){throw 'Owned second instance failed'}
  $main=[IntPtr]::Zero
  for($i=0;$i -lt 150;$i++){$main=[IdleWindowProbe]::FindMain($appProcess.Id);if($main -ne [IntPtr]::Zero -and [IdleWindowProbe]::IsWindowVisible($main)){break};if($appProcess.HasExited){throw 'App exited while warming tray'};Start-Sleep -Milliseconds 100}
  if($main -eq [IntPtr]::Zero -or -not [IdleWindowProbe]::IsWindowVisible($main)){throw 'Owned main window did not open'}
  [uint32]$warmOwner=0;$null=[IdleWindowProbe]::GetWindowThreadProcessId([IdleWindowProbe]::GetForegroundWindow(),[ref]$warmOwner)
  if($warmOwner -in @($appProcess.Id,$warmProcess.Id)){throw 'Owned warming app acquired real foreground'}
  $reapClock=[Diagnostics.Stopwatch]::StartNew()
  if(-not [IdleWindowProbe]::PostMessage($main,0x0010,[IntPtr]::Zero,[IntPtr]::Zero)){throw 'Could not post WM_CLOSE to the owned main window'}
  for($i=0;$i -lt 100;$i++){if(-not [IdleWindowProbe]::IsWindowVisible($main)){break};Start-Sleep -Milliseconds 50}
  if([IdleWindowProbe]::IsWindowVisible($main)){throw 'Owned CloseRequested did not hide the tray'}
  if(-not [IdleWindowProbe]::IsWindow($main)){throw 'Owned CloseRequested destroyed the tray before the idle deadline'}
  Write-Output 'Warm idle: waiting for actual owned HWND destruction after sixty hidden seconds.'
  while([IdleWindowProbe]::IsWindow($main) -and $reapClock.Elapsed.TotalSeconds -lt 90){
   if($appProcess.HasExited){throw 'Closing the last WebView exited the resident app'}
   [uint32]$warmOwner=0;$null=[IdleWindowProbe]::GetWindowThreadProcessId([IdleWindowProbe]::GetForegroundWindow(),[ref]$warmOwner)
   if($warmOwner -eq $appProcess.Id){throw 'Owned tray acquired real foreground'}
   Start-Sleep -Milliseconds 100
  }
  if([IdleWindowProbe]::IsWindow($main) -or $reapClock.Elapsed.TotalSeconds -lt 59){throw 'Owned HWND was not reclaimed at its idle deadline'}
  $reclamation=@{method='Owned second-instance open, then WM_CLOSE posted only to its verified main HWND. Actual IsWindow teardown observed; app remained resident. No CDP, command worker, real cursor, hotkeys or clipboard.';secondInstancePid=$warmProcess.Id;secondInstanceExitCode=$warmProcess.ExitCode;mainHwnd=$main.ToInt64();elapsedSeconds=$reapClock.Elapsed.TotalSeconds;hiddenBeforeDestruction=$true;actualHwndDestroyed=$true;noOwnedForegroundObserved=$true}
 }
 Write-Output 'Production idle: settling 20 seconds, CDP/tracing/command polling disabled.'
 Start-Sleep -Seconds 20
 $clock=[Diagnostics.Stopwatch]::StartNew();$foregroundChanges=@();$previousForeground=[IdleWindowProbe]::GetForegroundWindow();$threadStart=@{}
 $appProcess.Refresh();foreach($thread in $appProcess.Threads){$threadStart[$thread.Id]=$thread.TotalProcessorTime.TotalSeconds}
 do{
  if($appProcess.HasExited){throw 'App exited during sampling'}
  $all=@(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CreationDate,WorkingSetSize)
  $members=@{};$members[$appProcess.Id]=$true
  do{$added=$false;foreach($entry in $all){if(-not $members.ContainsKey([int]$entry.ProcessId) -and $members.ContainsKey([int]$entry.ParentProcessId)){$members[[int]$entry.ProcessId]=$true;$added=$true}}}while($added)
  $family=@($all|Where-Object {$members.ContainsKey([int]$_.ProcessId)})
  if(-not @($family|Where-Object {$_.ProcessId -eq $appProcess.Id}).Count){throw 'App missing from process snapshot'}
  $live=@{}
  foreach($entry in $family){$key="$($entry.ProcessId)/$($entry.CreationDate.ToUniversalTime().ToString('o'))";if(-not $handles.ContainsKey($key)){$handles[$key]=[IdleCpuHandle]::new($entry.ProcessId);$initial[$key]=0.0;if($samples.Count -eq 0){$initial[$key]=$handles[$key].CpuSeconds()}};$entries[$key]=$entry;$live[$key]=$true}
  $cpu=0.0;$processes=@()
  foreach($key in $handles.Keys){$entry=$entries[$key];$time=$handles[$key].CpuSeconds();$cpu+=$time-$initial[$key];$processes+=@{id=$entry.ProcessId;parent=$entry.ParentProcessId;name=$entry.Name;cpuSeconds=$time;present=$live.ContainsKey($key);workingSetBytes=$(if($live.ContainsKey($key)){[long]$entry.WorkingSetSize}else{0})}}
  $foreground=[IdleWindowProbe]::GetForegroundWindow()
  if($foreground -ne $previousForeground){[uint32]$ownerId=0;$null=[IdleWindowProbe]::GetWindowThreadProcessId($foreground,[ref]$ownerId);$foregroundChanges+=@{before=$previousForeground.ToInt64();after=$foreground.ToInt64();owner=$ownerId;ownedByApp=$members.ContainsKey([int]$ownerId)};$previousForeground=$foreground}
  $samples.Add(@{elapsedMs=$clock.Elapsed.TotalMilliseconds;totalCpuSeconds=$cpu;workingSetBytes=[long](($family|Measure-Object WorkingSetSize -Sum).Sum);processes=$processes})
  if($samples.Count -eq 1){Write-Output 'Production idle: sampling app and descendants for 60 seconds.'}
  $remaining=60000-($clock.Elapsed.TotalMilliseconds-$samples[0].elapsedMs)
  if($remaining -gt 0){Start-Sleep -Milliseconds ([int][math]::Min(1000,[math]::Ceiling($remaining)))}
 }while($remaining -gt 0)
 $elapsed=($samples[$samples.Count-1].elapsedMs-$samples[0].elapsedMs)/1000.0
 if($elapsed -lt 60){throw 'Incomplete 60-second sample'}
 $cpu=$samples[$samples.Count-1].totalCpuSeconds-$samples[0].totalCpuSeconds;$percent=100*$cpu/$elapsed;$rounded=[math]::Round($percent,1)
 $ws=$samples|Measure-Object workingSetBytes -Average -Maximum -Minimum
 $threadCpu=@();$appProcess.Refresh();foreach($thread in $appProcess.Threads){$threadCpu+=@{id=$thread.Id;name=[IdleWindowProbe]::ThreadName($thread.Id);cpuSeconds=$thread.TotalProcessorTime.TotalSeconds-$(if($threadStart.ContainsKey($thread.Id)){$threadStart[$thread.Id]}else{0})}}
 $webviews=@($entries.Values|Where-Object {$_.Name -eq 'msedgewebview2.exe'}).Count
 $appFocus=@($foregroundChanges|Where-Object {$_.ownedByApp}).Count
 $report=@{measuredAtUtc=[DateTime]::UtcNow.ToString('o');sourceCommit=(& git -C $root rev-parse HEAD);executableSha256=(Get-FileHash -LiteralPath $exePath -Algorithm SHA256).Hash.ToLowerInvariant();renderer='production hybrid native idle';warmupSeconds=20;elapsedSeconds=$elapsed;cpuSeconds=$cpu;oneCoreCpuPercent=$percent;oneCoreCpuPercentOneDecimal=$rounded;machineCpuPercent=$percent/[Environment]::ProcessorCount;workingSetBytes=@{mean=$ws.Average;peak=$ws.Maximum;minimum=$ws.Minimum};observedProcessCount=$entries.Count;observedWebviewCount=$webviews;observedChildrenFinalCpuIncludedAfterExit=$true;meanSnapshotIntervalMs=1000*$elapsed/($samples.Count-1);samples=$samples.ToArray();foregroundChanges=$foregroundChanges;noAppOrDescendantActivation=($appFocus -eq 0);actualHwnd=$hwnd.ToInt64();extendedStyles=$flags;dpi=$dpi;scalingPercent=100*$dpi/96;refresh=@{numerator=$refresh[0];denominator=$refresh[1];hz=$refresh[2];source='DwmGetCompositionTimingInfo'};isolation=@{disposableProfile=$true;realCursorUntouched=$true;displaySettingsUntouched=$true;osIntegrationsUntouched=$true;cdpAndTracingDisabled=$true;commandPollingDisabled=$true;clipboardWatcherDisabled=$true};cpuMethod='100 * sum(app and descendant CPU seconds) / elapsed wall seconds; nearest one decimal for 0.0% gate; raw and machine-normalized values retained.';idleBudgetPass=($rounded -eq 0.0 -and $webviews -eq 0 -and $appFocus -eq 0);historicalV0LimitationRetained=$true}
 $memoryPass=$ws.Average -le $referenceMean*1.15 -and $ws.Maximum -le $referencePeak*1.15
 $report.workingSetBudget=@{reference='progress/v2/M1/v04-native-performance.json';referenceSha256=(Get-FileHash -LiteralPath $referencePath -Algorithm SHA256).Hash.ToLowerInvariant();renderer='selected V0.4 native compact fallback';referenceMeanBytes=$referenceMean;referencePeakBytes=$referencePeak;maximumMeanBytes=$referenceMean*1.15;maximumPeakBytes=$referencePeak*1.15;meanRatio=$ws.Average/$referenceMean;peakRatio=$ws.Maximum/$referencePeak;pass=$memoryPass;method='Compare total app-and-descendant mean and peak working sets to the selected native V0 trial, each with a 15% allowance. Failed all-WebView V0 trial is not used as an easier reference.'}
 $report.idleBudgetPass=$report.idleBudgetPass -and $memoryPass
 $report.machine=@{os=$machine.Caption;version=$machine.Version;build=$machine.BuildNumber;architecture=$machine.OSArchitecture;logicalProcessors=[Environment]::ProcessorCount}
 $report.phase=$(if($WarmTray){'after opening, hiding and reclaiming the real tray'}else{'cold native idle; tray never allocated'})
 $report.trayReclamation=$reclamation
 $report.threadCpu=$threadCpu;$report.isolation.fixedCursorFixture=$true;$report.sourceWorkingTreeDirty=[bool](& git -C $root status --porcelain);Json $output $report
 Write-Output ("Production idle: {0:N6}% of one core ({1:N1}% rounded); mean working set {2:N3} MB; {3} WebView2 processes." -f $percent,$rounded,($ws.Average/1000000),$webviews)
 if(-not $report.idleBudgetPass){throw "Idle budget failed; evidence retained at $output"}
}finally{
 foreach($handle in $handles.Values){$handle.Dispose()}
 if($appProcess -and -not $appProcess.HasExited){Stop-Process -Id $appProcess.Id -Force;$appProcess.WaitForExit()}
 if($warmProcess -and -not $warmProcess.HasExited){Stop-Process -Id $warmProcess.Id -Force;$warmProcess.WaitForExit()}
 foreach($name in $names){if($null -eq $original[$name]){Remove-Item -LiteralPath ("Env:"+$name) -ErrorAction SilentlyContinue}else{[Environment]::SetEnvironmentVariable($name,$original[$name],'Process')}}
}
