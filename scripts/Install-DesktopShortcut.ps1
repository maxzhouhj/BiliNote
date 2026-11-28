$ErrorActionPreference = 'Stop'
$projectDir = Split-Path -Parent $PSScriptRoot
$desktopDir = [Environment]::GetFolderPath('Desktop')
$shell = New-Object -ComObject WScript.Shell
$iconPath = Join-Path $projectDir 'BillNote_frontend\src-tauri\icons\icon.ico'
$entries = @{
    'BiliNote' = 'Both'
    'BiliNote-dev' = 'Both'
    'BiliNote-backend' = 'Backend'
    'BiliNote-frontend' = 'Frontend'
}
foreach ($name in $entries.Keys) {
    $shortcutPath = Join-Path $desktopDir "$name.lnk"
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $shortcut.Arguments = '-NoLogo -NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $PSScriptRoot 'Start-BiliNote.ps1') + '" -Service ' + $entries[$name]
    $shortcut.WorkingDirectory = $projectDir
    $shortcut.Description = "Start BiliNote ($($entries[$name])). Close its window to stop its services."
    $shortcut.WindowStyle = if ($entries[$name] -eq 'Backend') { 1 } else { 7 }
    if (Test-Path -LiteralPath $iconPath) { $shortcut.IconLocation = "$iconPath,0" }
    $shortcut.Save()
    Write-Host "Created: $shortcutPath"
}
