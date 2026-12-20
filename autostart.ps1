# Run once to start Hackitty quietly whenever you sign in. Run again to turn that off.
param([string]$Folder = [Environment]::GetFolderPath('Startup'))
$link = Join-Path $Folder 'Hackitty.lnk'
if (Test-Path -LiteralPath $link) {
    Remove-Item -LiteralPath $link
    Write-Host 'Turned off. Hackitty will no longer start with Windows.'
    exit
}
$server = Join-Path $PSScriptRoot 'server.js'
$command = "Start-Process node -WindowStyle Hidden -ArgumentList '""$($server.Replace("'", "''"))""'"
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
$shortcut.TargetPath = 'powershell.exe'
$shortcut.Arguments = "-NoProfile -WindowStyle Hidden -EncodedCommand $encoded"
$shortcut.WindowStyle = 7
$shortcut.Save()
Write-Host 'Done. Hackitty will start in the background each time you sign in.'
Write-Host 'Run this file again to turn it off.'
