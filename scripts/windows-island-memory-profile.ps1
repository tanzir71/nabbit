param([string]$Exe='src-tauri/target/release/nabbit.exe',[ValidatePattern('^v73-[a-z0-9-]+$')][string]$Prefix='v73-memory-a')
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$exePath=(Resolve-Path -LiteralPath (Join-Path $root $Exe)).Path
$output=Join-Path $root "progress/v2/M12/$Prefix.json"
if(Test-Path -LiteralPath $output){throw 'Use a fresh profile prefix.'}
if(Get-Process -Name nabbit -ErrorAction SilentlyContinue){throw 'Existing Nabbit is left untouched.'}
$trial=Join-Path $root ('.tools/island-memory-'+[guid]::NewGuid())
New-Item -ItemType Directory -Path $trial|Out-Null
$names=@('NABBIT_APP_DATA_DIR','NABBIT_ISLAND_ACCEPTANCE','NABBIT_ISLAND_LAYOUT','NABBIT_ACCEPTANCE_CURSOR','NABBIT_ACCEPTANCE_CURSOR_STATIC','NABBIT_ACCEPTANCE_COMMAND_DIR','NABBIT_ISLAND_SPIKE','WEBVIEW2_USER_DATA_FOLDER','WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS')
$original=@{};foreach($name in $names){$original[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
function Json($path,$value){[IO.File]::WriteAllText($path,($value|ConvertTo-Json -Depth 15)+"`n",[Text.UTF8Encoding]::new($false))}
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Diagnostics;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class OwnedMemoryProfile {
 [StructLayout(LayoutKind.Sequential)] struct WsInfo { public IntPtr Address; public UIntPtr Flags; }
 [StructLayout(LayoutKind.Sequential)] struct Counters {
  public uint Size,PageFaults;
  public UIntPtr PeakWorkingSet,WorkingSet,PeakPagedPool,PagedPool,PeakNonpagedPool,NonpagedPool,PageFile,PeakPageFile,PrivateBytes;
 }
 public delegate bool Callback(IntPtr hwnd,IntPtr data);
 [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(uint access,bool inherit,int pid);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
 [DllImport("psapi.dll",SetLastError=true)] static extern bool QueryWorkingSetEx(IntPtr process,[In,Out] WsInfo[] data,int bytes);
 [DllImport("psapi.dll",SetLastError=true)] static extern bool GetProcessMemoryInfo(IntPtr process,ref Counters counters,uint size);
 [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback,IntPtr data);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd,StringBuilder text,int count);
 [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll",SetLastError=true)] public static extern bool PostMessage(IntPtr hwnd,uint message,IntPtr w,IntPtr l);
 public static uint Owner(IntPtr hwnd){uint pid;GetWindowThreadProcessId(hwnd,out pid);return pid;}
 public static IntPtr Main(int pid){IntPtr found=IntPtr.Zero;EnumWindows((hwnd,p)=>{if(Owner(hwnd)!=pid)return true;var text=new StringBuilder(256);GetWindowText(hwnd,text,256);if(text.ToString()!="Nabbit")return true;found=hwnd;return false;},IntPtr.Zero);return found;}
 public static object Snapshot(int pid){
  var handle=OpenProcess(0x410,false,pid);if(handle==IntPtr.Zero)throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
  try {
   var counters=new Counters();counters.Size=(uint)Marshal.SizeOf<Counters>();
   if(!GetProcessMemoryInfo(handle,ref counters,counters.Size))throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
   var modules=new List<object>();long total=0,sharedTotal=0;
   using(var process=Process.GetProcessById(pid)){
    foreach(ProcessModule module in process.Modules){
     long resident=0,shared=0;
     for(int offset=0;offset<module.ModuleMemorySize;){
      int count=Math.Min(4096,(module.ModuleMemorySize-offset+4095)/4096);var pages=new WsInfo[count];
      for(int i=0;i<count;i++)pages[i].Address=new IntPtr(module.BaseAddress.ToInt64()+offset+(long)i*4096);
      if(!QueryWorkingSetEx(handle,pages,count*Marshal.SizeOf<WsInfo>()))throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
      foreach(var page in pages){ulong flags=page.Flags.ToUInt64();if((flags&1)!=0){resident+=4096;if((flags&(1ul<<15))!=0)shared+=4096;}}
      offset+=count*4096;
     }
     total+=resident;sharedTotal+=shared;
     modules.Add(new {name=module.ModuleName,path=module.FileName,imageBytes=module.ModuleMemorySize,residentBytes=resident,sharedResidentBytes=shared,privateImageResidentBytes=resident-shared});
    }
   }
   return new {pid,workingSetBytes=counters.WorkingSet.ToUInt64(),privateCommittedBytes=counters.PrivateBytes.ToUInt64(),imageResidentBytes=total,sharedImageResidentBytes=sharedTotal,nonImageResidentBytes=(long)counters.WorkingSet.ToUInt64()-total,modules};
  } finally {CloseHandle(handle);}
 }
}
'@
$appProcess=$null;$second=$null;$cold=$null;$warm=$null;$failure=$null
try{
 $env:NABBIT_APP_DATA_DIR=Join-Path $trial 'app-data';$env:NABBIT_ISLAND_ACCEPTANCE='1';$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $trial 'webview';$env:NABBIT_ACCEPTANCE_CURSOR_STATIC='1'
 foreach($name in @('NABBIT_ACCEPTANCE_COMMAND_DIR','NABBIT_ISLAND_SPIKE','WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS')){Remove-Item -LiteralPath ("Env:"+$name) -ErrorAction SilentlyContinue}
 $env:NABBIT_ACCEPTANCE_CURSOR=Join-Path $trial 'cursor.json';Json $env:NABBIT_ACCEPTANCE_CURSOR @{x=9000;y=9000;leftDown=$false}
 $env:NABBIT_ISLAND_LAYOUT=Join-Path $trial 'layout.json';Json $env:NABBIT_ISLAND_LAYOUT @{monitors=@(@{id='primary';name='Memory fixture';primary=$true;bounds=@{x=0;y=0;width=1920;height=1080};workArea=@{x=0;y=0;width=1920;height=1032};scaleFactor=1});cursor=@{x=9000;y=9000}}
 & python (Join-Path $root 'spikes/island/seed_acceptance.py') $env:NABBIT_APP_DATA_DIR
 if($LASTEXITCODE -ne 0){throw 'Seeding failed'}
 $appProcess=Start-Process -FilePath $exePath -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardError (Join-Path $trial 'stderr.log') -PassThru
 Start-Sleep -Seconds 20
 if($appProcess.HasExited){throw 'Owned app exited'}
 $cold=[OwnedMemoryProfile]::Snapshot($appProcess.Id)
 $second=Start-Process -FilePath $exePath -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardError (Join-Path $trial 'second-stderr.log') -PassThru
 if(-not $second.WaitForExit(15000) -or $second.ExitCode -ne 0){throw 'Owned second instance failed'}
 $main=[IntPtr]::Zero
 for($i=0;$i -lt 150;$i++){$main=[OwnedMemoryProfile]::Main($appProcess.Id);if($main -ne [IntPtr]::Zero -and [OwnedMemoryProfile]::IsWindowVisible($main)){break};Start-Sleep -Milliseconds 100}
 if($main -eq [IntPtr]::Zero -or -not [OwnedMemoryProfile]::IsWindowVisible($main)){throw 'Main did not open'}
 if([OwnedMemoryProfile]::Owner([OwnedMemoryProfile]::GetForegroundWindow()) -eq $appProcess.Id){throw 'Owned app became foreground'}
 if([OwnedMemoryProfile]::Owner($main) -ne $appProcess.Id){throw 'Main HWND ownership changed'}
 if(-not [OwnedMemoryProfile]::PostMessage($main,0x10,[IntPtr]::Zero,[IntPtr]::Zero)){throw 'Owned WM_CLOSE failed'}
 $clock=[Diagnostics.Stopwatch]::StartNew()
 while([OwnedMemoryProfile]::IsWindow($main) -and $clock.Elapsed.TotalSeconds -lt 90){if($appProcess.HasExited){throw 'Resident app exited'};if([OwnedMemoryProfile]::Owner([OwnedMemoryProfile]::GetForegroundWindow()) -eq $appProcess.Id){throw 'Owned app became foreground'};Start-Sleep -Milliseconds 100}
 if([OwnedMemoryProfile]::IsWindow($main)){throw 'Owned tray was not reclaimed'}
 Start-Sleep -Seconds 20
 $warm=[OwnedMemoryProfile]::Snapshot($appProcess.Id)
}catch{$failure=$_.ToString();throw}
finally{
 Json $output @{recordedAtUtc=[DateTime]::UtcNow.ToString('o');executableSha256=(Get-FileHash -LiteralPath $exePath -Algorithm SHA256).Hash.ToLowerInvariant();profile=$trial;method='Read-only GetProcessMemoryInfo and QueryWorkingSetEx over the owned process module ranges. Page contents are never read. Separate from CPU/working-set budget measurement; no working-set trimming.';cold=$cold;warm=$warm;failure=$failure;realCursorUntouched=$true;realClipboardUntouched=$true;cdpAndCommandPollingDisabled=$true}
 foreach($owned in @($appProcess,$second)){if($owned -and -not $owned.HasExited){Stop-Process -Id $owned.Id -Force;$owned.WaitForExit()}}
 foreach($name in $names){if($null -eq $original[$name]){Remove-Item -LiteralPath ("Env:"+$name) -ErrorAction SilentlyContinue}else{[Environment]::SetEnvironmentVariable($name,$original[$name],'Process')}}
}
