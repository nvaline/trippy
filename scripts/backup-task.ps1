# The nightly backup, as the scheduled task runs it (F-169).
#
# Kept deliberately thin: all real logic lives in db-backup.mjs and
# backup-offsite.mjs, which are what a human runs too -- this wrapper only
# resolves npm (a scheduled task gets a minimal environment), runs the two
# steps, and appends one line per step to a log beside the backups.
#
# The offsite half is attempted only when BACKUP_PASSPHRASE is present in
# .env.audit; its absence is LOGGED as skipped rather than failed, because a
# machine without the passphrase can still take the local backup -- and the
# backup_runs row that db-backup.mjs records will carry offsite=false, so the
# gap is visible in data rather than only in this log.
#
# Failure visibility does NOT depend on anyone reading this log: a failed or
# never-started run records no backup_runs row, and uptime.yml alarms on
# staleness past 48h. The log exists to answer "why", not "whether".
#
# ASCII only: PowerShell 5.1 reads BOM-less UTF-8 scripts as ANSI.

$ErrorActionPreference = 'Continue'

$repo = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $env:USERPROFILE 'trippy-backups\logs'
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Force $logDir | Out-Null }
$log = Join-Path $logDir 'backup-task.log'

function Write-Log([string] $message) {
  $line = "$([DateTime]::Now.ToString('yyyy-MM-dd HH:mm:ss'))  $message"
  Add-Content -Path $log -Value $line -Encoding utf8
  Write-Host $line
}

# npm.cmd, not npm: Start-Process/call of the bare name resolves the .ps1 shim
# under some hosts, and a scheduled task's PATH may not include nvm's dir.
$npm = $null
$candidate = Get-Command npm.cmd -ErrorAction SilentlyContinue
if ($candidate) { $npm = $candidate.Source }
if (-not $npm -and (Test-Path 'C:\nvm4w\nodejs\npm.cmd')) { $npm = 'C:\nvm4w\nodejs\npm.cmd' }
if (-not $npm) {
  Write-Log 'FAIL  npm.cmd not found on PATH or at C:\nvm4w\nodejs -- nothing ran'
  exit 1
}

Set-Location $repo
Write-Log 'START nightly backup'

& $npm run db:backup 2>&1 | Out-String | ForEach-Object { $_.TrimEnd() } | Out-Null
$backupExit = $LASTEXITCODE
if ($backupExit -ne 0) {
  Write-Log "FAIL  db:backup exited $backupExit -- no run recorded, the staleness alarm will fire"
  exit 1
}
Write-Log 'OK    db:backup (dump verified, mirror synced, run recorded)'

$hasPassphrase = Select-String -Path (Join-Path $repo '.env.audit') -Pattern '^BACKUP_PASSPHRASE=' -Quiet
if (-not $hasPassphrase) {
  Write-Log 'SKIP  db:backup:offsite -- no BACKUP_PASSPHRASE on this machine (backup_runs row stays offsite=false)'
  exit 0
}

& $npm run db:backup:offsite 2>&1 | Out-String | Out-Null
$offsiteExit = $LASTEXITCODE
if ($offsiteExit -ne 0) {
  Write-Log "FAIL  db:backup:offsite exited $offsiteExit -- local backup is good, the second copy is not"
  exit 1
}
Write-Log 'OK    db:backup:offsite (encrypted, copied, round-trip verified)'
exit 0
