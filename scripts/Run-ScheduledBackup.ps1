param([string]$HomeDir,[string]$BackupDir,[string]$NodePath='C:\Program Files\nodejs\node.exe')
$ErrorActionPreference = 'Stop'
$OutputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $OutputEncoding
$TaskRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if($HomeDir){
    if(!$BackupDir -or ![IO.Path]::IsPathFullyQualified($HomeDir)){exit 1}
    if(!(Test-Path -LiteralPath (Join-Path $HomeDir 'app\enabled'))){exit 0}
    $env:VIKINGPM_HOME=$HomeDir
    $env:VIKINGPM_BACKUP_DIR=$BackupDir
}else{
    $HomeDir='F:\VikingPM'
    $env:VIKINGPM_HOME=$null
    $env:VIKINGPM_BACKUP_DIR=$null
}
$LogDir=Join-Path $HomeDir 'logs'
$StatusPath = Join-Path $LogDir 'backup-status.json'
$OutputPath = Join-Path $LogDir 'backup-latest.out.log'
$ErrorPath = Join-Path $LogDir 'backup-latest.err.log'
$BackupMutex = New-Object System.Threading.Mutex($false, 'Local\VikingPM-Daily-Backup')
$Locked = $false
$StartedAt = [DateTimeOffset]::Now.ToString('o')
try {
    try { $Locked = $BackupMutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $Locked = $true }
    if (-not $Locked) { exit 0 }
    @{ state = 'running'; startedAt = $StartedAt } | ConvertTo-Json | Set-Content -LiteralPath $StatusPath -Encoding UTF8
    $env:VIKINGPM_SCHEDULED_BACKUP = '1'
    $ScriptPath = Join-Path $TaskRoot 'scripts\backup-to-share.mjs'
    & $NodePath $ScriptPath 1> $OutputPath 2> $ErrorPath
    if ($LASTEXITCODE -ne 0) { throw 'Backup failed' }
    $Report = Get-Content -LiteralPath $OutputPath -Raw | ConvertFrom-Json
    if (-not $Report.restoreVerified -or -not $Report.exactSnapshotRowsMatched -or $Report.restoreDatabaseRetained -ne $false) { throw 'Verification incomplete' }
    @{ state = 'success'; startedAt = $StartedAt; finishedAt = [DateTimeOffset]::Now.ToString('o'); backupFile = $Report.backupFile; sharedFile = $Report.sharedFile; sha256 = $Report.sha256 } | ConvertTo-Json | Set-Content -LiteralPath $StatusPath -Encoding UTF8
    Write-Output '备份及恢复验证成功，已复制到公司共享目录。'
} catch {
    if ($Locked) {
        @{ state = 'failed'; startedAt = $StartedAt; finishedAt = [DateTimeOffset]::Now.ToString('o'); message = '备份未完成，请检查数据库、共享盘连接和固定错误日志；既有备份保留。' } | ConvertTo-Json | Set-Content -LiteralPath $StatusPath -Encoding UTF8
    }
    Write-Output '自动备份未完成，既有备份保留。'
    exit 1
} finally {
    if ($Locked) { $BackupMutex.ReleaseMutex() }
    $BackupMutex.Dispose()
}
