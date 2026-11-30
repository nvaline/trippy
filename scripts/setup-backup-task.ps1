# Registers the nightly backup as a Windows Scheduled Task (F-169) -- defined
# as code, not clicked, for the same reason setup-uptimerobot.mjs exists:
# dashboard-only configuration is the drift this repo complains about
# everywhere else, and a task somebody once created by hand is a task nobody
# can re-create after the machine dies.
#
#   npm run backup:task:dry     # print what would be registered, change nothing
#   npm run backup:task:setup   # register (or update) the task, then read it back
#
# Idempotent by task name: re-running replaces the definition rather than
# stacking a second task.
#
# Decisions encoded here, so they are reviewable:
#   * 03:30 daily (owner choice, 2026-08-13). The storage sweeper's cron is
#     04:23 UTC on Supabase's side; they touch different systems and do not
#     interact.
#   * StartWhenAvailable: a night the machine slept runs on wake instead of
#     silently skipping -- the alarm threshold (48h) tolerates one miss, so
#     this flag is what keeps an ordinary sleep schedule from paging.
#   * WakeToRun as well (2026-11-30): StartWhenAvailable alone proved
#     unreliable. It caught up on wake on 11-24 and 11-25, then silently did
#     not on the next three wakes (11-26, 11-27, 11-30), with the user logged
#     on throughout and no condition gating it -- the backup went 120h stale
#     and the uptime alarm fired for three days. Waking the machine at the
#     scheduled time stops depending on the catch-up path at all; the
#     catch-up stays as the fallback. Needs the power plan's "Allow wake
#     timers" on (powercfg /q SCHEME_CURRENT SUB_SLEEP RTCWAKE -> index 1).
#   * INTERACTIVE logon by default: runs while the user is logged on, which
#     includes a locked screen -- the overnight reality of this desktop -- and
#     needs no elevation to register. The gap (a reboot nobody logged into) is
#     exactly what the 48h staleness alarm exists to catch. -ServiceMode
#     switches to S4U (runs with nobody logged on, no stored password), which
#     Windows only permits from an ELEVATED shell -- measured: Access is
#     denied from a normal one.
#   * Battery flags allow running unplugged: a laptop lid-up at 03:30 should
#     back up, not wait for mains.
#
# ASCII only: PowerShell 5.1 reads BOM-less UTF-8 scripts as ANSI.

param([switch] $DryRun, [switch] $ServiceMode)

$taskName = 'trippy nightly backup'
$repo = Split-Path -Parent $PSScriptRoot
$runner = Join-Path $repo 'scripts\backup-task.ps1'
$time = '03:30'

if (-not (Test-Path $runner)) {
  Write-Error "setup-backup-task: $runner does not exist"
  exit 1
}

# -WindowStyle Hidden: an Interactive task opens its console IN THE USER'S
# SESSION, and a mystery PowerShell window at 03:30 invites exactly one
# response — closing it, which kills the backup with 0xC000013A (console
# terminated). Measured on this task's first-ever run.
$actionArgs = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$runner`""
$logonType = if ($ServiceMode) { 'S4U' } else { 'Interactive' }
$logonNote = if ($ServiceMode) { 'S4U -- runs without logon; registering needs an elevated shell' } else { 'Interactive -- runs while logged on (locked is fine); skipped runs trip the 48h alarm' }

Write-Host "task:     $taskName"
Write-Host "runs:     powershell.exe $actionArgs"
Write-Host "schedule: daily at $time, wakes the machine to run, catches up after a missed start"
Write-Host "as:       $env:USERNAME ($logonNote)"

if ($DryRun) {
  Write-Host "`nDRY RUN: nothing registered."
  $existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  if ($existing) {
    Write-Host "the task ALREADY EXISTS (state: $($existing.State)); setup would replace its definition."
  } else {
    Write-Host 'the task does not exist yet; setup would create it.'
  }
  exit 0
}

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $actionArgs
$trigger = New-ScheduledTaskTrigger -Daily -At $time
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2)
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType $logonType -RunLevel Limited

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null

# Read back rather than trusting the call -- the setup-uptimerobot rule.
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
$info = Get-ScheduledTaskInfo -TaskName $taskName
Write-Host "`nregistered. state: $($task.State), next run: $($info.NextRunTime)"
Write-Host "log: $env:USERPROFILE\trippy-backups\logs\backup-task.log"
