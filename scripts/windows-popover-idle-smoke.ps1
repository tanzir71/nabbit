param([string]$Exe='src-tauri/target/release/nabbit.exe',[ValidatePattern('^v7[35]-[a-z0-9-]+$')][string]$Prefix='v73-lifecycle-a')
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$exePath=(Resolve-Path -LiteralPath (Join-Path $root $Exe)).Path
if(Get-Process -Name nabbit -ErrorAction SilentlyContinue){throw 'An existing Nabbit process is left untouched.'}
$folder=Join-Path $root 'progress/v2/M12'
$reportPath=Join-Path $folder "$Prefix.json"
$nativePath=Join-Path $folder "$Prefix-native.json"
if((Test-Path -LiteralPath $reportPath) -or (Test-Path -LiteralPath $nativePath)){throw 'Use a fresh evidence prefix.'}
$trial=Join-Path $root ('.tools/popover-idle-'+[guid]::NewGuid())
New-Item -ItemType Directory -Path $trial|Out-Null
$names=@('NABBIT_APP_DATA_DIR','NABBIT_ISLAND_ACCEPTANCE','NABBIT_ISLAND_LAYOUT','NABBIT_ACCEPTANCE_COMMAND_DIR','NABBIT_ACCEPTANCE_CURSOR','NABBIT_ACCEPTANCE_CURSOR_STATIC','NABBIT_ISLAND_SPIKE','WEBVIEW2_USER_DATA_FOLDER','WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS')
$original=@{};foreach($name in $names){$original[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
function Json($path,$value){[IO.File]::WriteAllText($path,($value|ConvertTo-Json -Depth 25)+"`n",[Text.UTF8Encoding]::new($false))}
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class PopoverIdleProbe {
 public delegate bool Callback(IntPtr hwnd,IntPtr param);
 [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback,IntPtr param);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd,StringBuilder text,int count);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 public static uint Owner(IntPtr hwnd){uint pid;GetWindowThreadProcessId(hwnd,out pid);return pid;}
 public static IntPtr Find(int id){IntPtr found=IntPtr.Zero;EnumWindows((hwnd,p)=>{if(Owner(hwnd)!=id)return true;var text=new StringBuilder(256);GetWindowText(hwnd,text,256);if(text.ToString()!="Nabbit")return true;found=hwnd;return false;},IntPtr.Zero);return found;}
}
'@
function Command($fields=@{}){
 $id=[guid]::NewGuid().ToString();$request=@{id=$id};foreach($key in $fields.Keys){$request[$key]=$fields[$key]}
 $path=Join-Path $env:NABBIT_ACCEPTANCE_COMMAND_DIR 'island-request.json';Json "$path.tmp" $request;[IO.File]::Move("$path.tmp",$path)
 for($i=0;$i -lt 300;$i++){
  $response=$null;try{$response=Get-Content -LiteralPath (Join-Path $env:NABBIT_ACCEPTANCE_COMMAND_DIR 'island-response.json') -Raw -ErrorAction Stop|ConvertFrom-Json}catch{}
  if($response -and $response.id -eq $id){if($response.error -or $response.snapshot.lastError){throw "Native fixture failed: $($response.error) $($response.snapshot.lastError)"};return $response.snapshot}
  if($appProcess.HasExited){throw "Owned app exited; logs at $trial"};Start-Sleep -Milliseconds 100
 };throw "Owned native command timeout; logs at $trial"
}
$appProcess=$null;$driverExit=$null;$final=$null;$failure=$null
try{
 $env:NABBIT_APP_DATA_DIR=Join-Path $trial 'app-data';$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $trial 'webview';$env:NABBIT_ISLAND_ACCEPTANCE='1';$env:NABBIT_ACCEPTANCE_CURSOR_STATIC='1'
 Remove-Item Env:NABBIT_ISLAND_SPIKE -ErrorAction SilentlyContinue
 $env:NABBIT_ACCEPTANCE_COMMAND_DIR=Join-Path $trial 'control';New-Item -ItemType Directory -Path $env:NABBIT_ACCEPTANCE_COMMAND_DIR|Out-Null
 $env:NABBIT_ACCEPTANCE_CURSOR=Join-Path $trial 'cursor.json';Json $env:NABBIT_ACCEPTANCE_CURSOR @{x=9000;y=9000;leftDown=$false}
 $env:NABBIT_ISLAND_LAYOUT=Join-Path $trial 'layout.json';Json $env:NABBIT_ISLAND_LAYOUT @{monitors=@(@{id='primary';name='Popover idle fixture';primary=$true;bounds=@{x=0;y=0;width=1920;height=1080};workArea=@{x=0;y=0;width=1920;height=1032};scaleFactor=1});cursor=@{x=9000;y=9000}}
 & python (Join-Path $root 'spikes/island/seed_acceptance.py') $env:NABBIT_APP_DATA_DIR
 if($LASTEXITCODE -ne 0){throw 'Fixture seeding failed'}
 $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0);$listener.Start();$port=$listener.LocalEndpoint.Port;$listener.Stop()
 $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=$port --remote-debugging-address=127.0.0.1"
 $appProcess=Start-Process -FilePath $exePath -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardError (Join-Path $trial 'stderr.log') -PassThru
 $initial=Command
 & node (Join-Path $root 'scripts/verify-popover-idle-native.mjs') "http://127.0.0.1:$port" $env:NABBIT_ACCEPTANCE_COMMAND_DIR $reportPath
 $driverExit=$LASTEXITCODE
 if($driverExit -ne 0){throw "Owned browser acceptance failed ($driverExit); logs at $trial"}
 $hwnd=[PopoverIdleProbe]::Find($appProcess.Id)
 if($hwnd -eq [IntPtr]::Zero -or -not [PopoverIdleProbe]::IsWindowVisible($hwnd)){throw 'Recreated main HWND is not actually visible'}
 $final=Command
 if($final.inputWatcher.ownForegroundEvents -ne 0 -or [PopoverIdleProbe]::Owner([PopoverIdleProbe]::GetForegroundWindow()) -eq $appProcess.Id){throw 'Owned app acquired real foreground'}
 $null=Command @{quit=$true}
 if(-not $appProcess.WaitForExit(15000)){throw 'Owned app failed to exit'}
}catch{$failure=$_.ToString();throw}
finally{
 Json $nativePath @{measuredAtUtc=[DateTime]::UtcNow.ToString('o');sourceCommit=(& git -C $root rev-parse HEAD);executableSha256=(Get-FileHash -LiteralPath $exePath -Algorithm SHA256).Hash.ToLowerInvariant();executableBytes=(Get-Item -LiteralPath $exePath).Length;disposableProfile=$trial;driverExit=$driverExit;initial=$initial;final=$final;recreatedMainHwnd=$(if($hwnd){$hwnd.ToInt64()}else{$null});failure=$failure;realCursorUntouched=$true;realClipboardUntouched=$true;osIntegrationsUntouched=$true;ownedProcessExited=($appProcess -and $appProcess.HasExited)}
 if($appProcess -and -not $appProcess.HasExited){Stop-Process -Id $appProcess.Id -Force;$appProcess.WaitForExit()}
 foreach($name in $names){if($null -eq $original[$name]){Remove-Item -LiteralPath ("Env:"+$name) -ErrorAction SilentlyContinue}else{[Environment]::SetEnvironmentVariable($name,$original[$name],'Process')}}
}
