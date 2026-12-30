[CmdletBinding(SupportsShouldProcess)]
param(
  [Parameter(Mandatory)][ValidateSet('Install','Start','Stop','Status','Uninstall','InstallBackup','UninstallBackup')]
  [string]$Action,
  [Parameter(Mandatory)][string]$HomeDir,
  [string]$Account,
  [string]$BackupDir,
  [switch]$SourceStopped
)
$ErrorActionPreference='Stop'
try {
  $base=(Resolve-Path -LiteralPath $HomeDir).Path
  if($base -notmatch '^[A-Za-z]:\\.+[^\\]$'){throw 'local directory required'}
  $node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
  $root=(Resolve-Path "$PSScriptRoot\..").Path
  $enabled=Join-Path $base 'app\enabled'
  $backup=$Action -like '*Backup'
  $name=if($backup){'VikingPM-SharedHost-Backup'}else{'VikingPM-SharedHost'}
  $tag="VikingPM P12 $root | $base"
  $task=Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
  if($task -and $task.Description -ne $tag){throw 'foreign task'}
  if($Action -like 'Install*'){
    if((& $node --version) -notmatch '^v24\.' -or $PSVersionTable.PSVersion.Major -lt 7){throw 'runtime'}
    if($task -or !$Account -or (Test-Path -LiteralPath $enabled)){throw 'not paused'}
    foreach($path in 'logs','app','security','data\postgres','runtime\pgsql\bin'){
      if(!(Test-Path -LiteralPath (Join-Path $base $path) -PathType Container)){throw 'layout'}
    }
    if($backup){
      if(!$BackupDir -or $BackupDir -notmatch '^\\\\[^\\]+\\[^\\]+' -or $BackupDir.Contains('"') -or $BackupDir.EndsWith('\') -or (Get-TimeZone).Id -ne 'China Standard Time'){throw 'share'}
      $runner=Join-Path $PSScriptRoot 'Run-ScheduledBackup.ps1'
      $argsText="-NoProfile -NonInteractive -WindowStyle Hidden -File ""$runner"" -HomeDir ""$base"" -BackupDir ""$BackupDir"" -NodePath ""$node"""
      $job=New-ScheduledTaskAction -Execute "$PSHOME\pwsh.exe" -Argument $argsText -WorkingDirectory $root
      $trigger=New-ScheduledTaskTrigger -Daily -At '21:00'
      $settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 1) -StartWhenAvailable
      if(!$PSCmdlet.ShouldProcess($name,'Register daily backup')){return}
      $login=Get-Credential -UserName $Account -Message 'Dedicated backup account with share access'
      if(!$login -or $login.UserName -ne $Account){throw 'account'}
      $null=Register-ScheduledTask -TaskName $name -Description $tag -Action $job -Trigger $trigger -Settings $settings -User $Account -Password $login.GetNetworkCredential().Password -RunLevel Limited
    }else{
      $job=New-ScheduledTaskAction -Execute $node -Argument ('"'+$PSScriptRoot+'\host.mjs" "' + $base + '"') -WorkingDirectory $root
      $trigger=New-ScheduledTaskTrigger -AtStartup
      $principal=New-ScheduledTaskPrincipal -UserId $Account -LogonType S4U -RunLevel Limited
      $settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([timespan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
      if(!$PSCmdlet.ShouldProcess($name,'Register paused supervisor')){return}
      $null=Register-ScheduledTask -TaskName $name -Description $tag -Action $job -Trigger $trigger -Settings $settings -Principal $principal
    }
    Write-Output 'Installed. Activation is separate.'
    return
  }
  if(!$task){throw 'not installed'}
  if($Action -eq 'Status'){
    $state='Paused'
    if(Test-Path -LiteralPath $enabled){
      $state='ManualCheck'
      if($task.State -eq 'Running'){
        $last=Get-Content -LiteralPath "$base\logs\host.log" -Tail 1 -ErrorAction SilentlyContinue
        if($last -notmatch 'manual check required$'){
          $state='Recovering'
          try{
            $port=[int](Get-Content -LiteralPath "$base\security\application.json" -Raw | ConvertFrom-Json).port
            $health=Invoke-RestMethod -Uri "http://127.0.0.1:$port/healthz" -TimeoutSec 4 -MaximumRedirection 0 -NoProxy
            if($health.status -eq 'ready' -and $last -notmatch 'occupied|retry in'){ $state='Ready' }
          }catch{ $state='Recovering' }
        }
      }
    }
    [pscustomobject]@{Health=$state;TaskState=$task.State;LastResult=(Get-ScheduledTaskInfo -InputObject $task).LastTaskResult}
    return
  }
  if($Action -like 'Uninstall*'){
    if((Test-Path -LiteralPath $enabled) -or $task.State -ne 'Ready'){throw 'stop first'}
    if($PSCmdlet.ShouldProcess($name,'Remove task only')){Unregister-ScheduledTask -InputObject $task -Confirm:$false}
    return
  }
  if($Action -eq 'Start'){
    if(!$SourceStopped -or $task.State -ne 'Ready' -or !(Test-Path -LiteralPath "$base\security\application.json" -PathType Leaf)){throw 'check restore and source'}
    if(!$PSCmdlet.ShouldProcess($name,'Activate on this computer')){return}
    $null=New-Item -ItemType File -Path $enabled -Force
    try{Start-ScheduledTask -InputObject $task}
    catch{Remove-Item -LiteralPath $enabled;throw}
    Write-Output 'Start requested. Check readiness in host.log and /healthz.'
  }else{
    if(!$PSCmdlet.ShouldProcess($name,'Pause and stop application')){return}
    if(Test-Path -LiteralPath $enabled){Remove-Item -LiteralPath $enabled}
    for($i=0;$i -lt 100;$i++){
      if((Get-ScheduledTask -TaskName $name -TaskPath '\').State -eq 'Ready'){
        Write-Output 'Supervisor stopped. PostgreSQL is managed separately.'
        return
      }
      Start-Sleep -Seconds 1
    }
    throw 'stop timeout'
  }
}catch{
  Write-Output 'Host operation failed. Check ownership, paths, account, maintenance and task state.'
  exit 1
}
