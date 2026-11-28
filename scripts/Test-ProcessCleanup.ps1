param([switch]$Owner, [switch]$Graceful)
$ErrorActionPreference = 'Stop'
$projectDir = Split-Path -Parent $PSScriptRoot
$testDir = Join-Path $projectDir '.runtime\cleanup-test'
New-Item -ItemType Directory -Path $testDir -Force | Out-Null
$resultPath = Join-Path $testDir 'processes.json'

if ($Owner) {
    Add-Type -Path (Join-Path $PSScriptRoot 'BiliNote.ProcessHost.cs')
    [BiliNoteProcessHost]::AttachLauncher()
    $env:BILINOTE_LIFETIME_RESULT = $resultPath
    $node = (Get-Command node.exe).Source
    [BiliNoteProcessHost]::Start($node, ('"' + (Join-Path $testDir 'child.cjs') + '"'), $testDir, (Join-Path $testDir 'child')) | Out-Null
    while (!(Test-Path -LiteralPath $resultPath)) { Start-Sleep -Milliseconds 100 }
    if ($Graceful) {
        Start-Sleep -Milliseconds 500
        [BiliNoteProcessHost]::StopAll(0)
    }
    while ($true) { Start-Sleep -Seconds 1 }
}

@'
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {stdio: 'ignore'});
fs.writeFileSync(process.env.BILINOTE_LIFETIME_RESULT, JSON.stringify({child: process.pid, grandchild: grandchild.pid}));
setInterval(() => {}, 1000);
'@ | Set-Content -LiteralPath (Join-Path $testDir 'child.cjs') -Encoding ASCII

foreach ($mode in @('forced', 'normal')) {
    if (Test-Path -LiteralPath $resultPath) { Remove-Item -LiteralPath $resultPath }
    $arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $PSCommandPath + '" -Owner'
    if ($mode -eq 'normal') { $arguments += ' -Graceful' }
    $ownerProcess = Start-Process powershell.exe -ArgumentList $arguments -WindowStyle Hidden -PassThru
    $descendants = $null
    try {
        $deadline = [DateTime]::UtcNow.AddSeconds(20)
        while (!(Test-Path -LiteralPath $resultPath) -and !$ownerProcess.HasExited -and [DateTime]::UtcNow -lt $deadline) {
            Start-Sleep -Milliseconds 100
        }
        if (!(Test-Path -LiteralPath $resultPath)) { throw "Test owner failed to start ($mode)." }
        $descendants = Get-Content -LiteralPath $resultPath -Raw | ConvertFrom-Json
        if ($mode -eq 'forced') { Stop-Process -Id $ownerProcess.Id -Force }
        if (!$ownerProcess.WaitForExit(10000)) { throw 'Owner failed to exit.' }
        Start-Sleep -Milliseconds 500
        foreach ($processId in @($descendants.child, $descendants.grandchild)) {
            if (Get-Process -Id $processId -ErrorAction SilentlyContinue) { throw "Orphan process remained: $processId" }
        }
        Write-Host "PASS: $mode shutdown ended child and grandchild processes."
    }
    finally {
        if (!$ownerProcess.HasExited) { Stop-Process -Id $ownerProcess.Id -Force }
        if ($descendants) {
            foreach ($processId in @($descendants.child, $descendants.grandchild)) {
                Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
            }
        }
    }
}
