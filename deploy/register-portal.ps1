# Start in the interactive desktop session.
$ErrorActionPreference = 'Stop'
$Agent = 'C:\Portal\Portal.exe'
if (!(Test-Path $Agent)) { throw 'Install Portal.exe first.' }
$User = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$Action = New-ScheduledTaskAction -Execute $Agent -Argument "--background"
$Trigger = New-ScheduledTaskTrigger -AtLogOn -User $User
$Principal = New-ScheduledTaskPrincipal -UserId $User -LogonType Interactive -RunLevel Limited
$Settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartInterval (New-TimeSpan -Minutes 1) -RestartCount 3 -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'Portal' -Action $Action -Trigger $Trigger -Principal $Principal -Settings $Settings
