$ErrorActionPreference = 'Stop'
$projectDir = Split-Path -Parent $PSScriptRoot
$runtimeDir = Join-Path $projectDir '.runtime'
$launcher = Join-Path $PSScriptRoot 'Start-BiliNote.ps1'
$ownedLaunchers = @()

function Get-FreePort {
    $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, 0)
    try { $listener.Start(); return $listener.LocalEndpoint.Port }
    finally { $listener.Stop() }
}

$backendPort = Get-FreePort
do { $frontendPort = Get-FreePort } while ($frontendPort -eq $backendPort)

function Start-TestLauncher([string]$Service) {
    $arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $launcher + '" -Service ' + $Service + " -BackendPort $backendPort -FrontendPort $frontendPort -NoBrowser -NoPause"
    $logPrefix = Join-Path $runtimeDir ("test-startup-$Service-" + [guid]::NewGuid().ToString('N'))
    $process = Start-Process powershell.exe -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardOutput "$logPrefix.out.log" -RedirectStandardError "$logPrefix.err.log"
    $script:ownedLaunchers += $process
    return $process
}

function Wait-Session([string]$Mode, [System.Diagnostics.Process]$Process) {
    $name = if ($Mode -eq 'Both') { 'session.json' } else { "$($Mode.ToLowerInvariant())-session.json" }
    $path = Join-Path $runtimeDir $name
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    while ([DateTime]::UtcNow -lt $deadline) {
        if ($Process.HasExited) { throw "$Mode launcher exited early. Check .runtime/test-startup-*.log and backend/logs/launcher." }
        if (Test-Path -LiteralPath $path) {
            try {
                $session = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
                if ($session.launcher_pid -eq $Process.Id) { return $session }
            }
            catch { } # Writer may still be flushing the JSON file.
        }
        Start-Sleep -Milliseconds 200
    }
    throw "$Mode launcher did not become ready."
}

function Get-Health([int]$Port) {
    $request = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$Port/api/sys_check")
    $request.Proxy = $null
    $request.Timeout = 3000
    $response = $request.GetResponse()
    $reader = New-Object System.IO.StreamReader($response.GetResponseStream())
    try { return $reader.ReadToEnd() | ConvertFrom-Json }
    finally { $reader.Dispose(); $response.Close() }
}

function Assert-PortFree([int]$Port) {
    $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
    try { $listener.Start() }
    catch { throw "Test port $Port was not released." }
    finally { $listener.Stop() }
}

try {
    $backendOwner = Start-TestLauncher 'Backend'
    $backendSession = Wait-Session 'Backend' $backendOwner
    if ($null -ne $backendSession.frontend_pid) { throw 'Backend-only mode started a frontend.' }
    if ((Get-Health $backendPort).code -ne 0) { throw 'Backend health check failed.' }
    Assert-PortFree $frontendPort

    $frontendOwner = Start-TestLauncher 'Frontend'
    $frontendSession = Wait-Session 'Frontend' $frontendOwner
    if ($null -ne $frontendSession.backend_pid) { throw 'Frontend-only mode started a backend.' }
    if ((Get-Health $frontendPort).code -ne 0) { throw 'Frontend proxy did not use the configured backend port.' }

    $duplicate = Start-TestLauncher 'Backend'
    if (!$duplicate.WaitForExit(10000) -or $duplicate.ExitCode -eq 0) { throw 'Duplicate backend launch was not rejected.' }
    if ((Get-Health $backendPort).code -ne 0) { throw 'Duplicate launch disturbed the running backend.' }
    Write-Host 'PASS: standalone services can coexist; duplicate launch is rejected; custom-port proxy works.'

    Stop-Process -Id $frontendOwner.Id -Force
    $frontendOwner.WaitForExit()
    Start-Sleep -Milliseconds 500
    Assert-PortFree $frontendPort
    if ((Get-Health $backendPort).code -ne 0) { throw 'Closing frontend stopped the separately owned backend.' }
    Stop-Process -Id $backendOwner.Id -Force
    $backendOwner.WaitForExit()
    Start-Sleep -Milliseconds 500
    Assert-PortFree $backendPort
    Write-Host 'PASS: each standalone launcher cleans only its own service.'

    # An unrelated process occupying a port must survive a failed launch.
    $blocker = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $backendPort)
    $blocker.Start()
    try {
        $conflict = Start-TestLauncher 'Both'
        if (!$conflict.WaitForExit(10000) -or $conflict.ExitCode -eq 0) { throw 'Port conflict was not rejected.' }
        if (!$blocker.Server.IsBound) { throw 'Port-conflict handling disturbed the unrelated listener.' }
        Assert-PortFree $frontendPort
    }
    finally { $blocker.Stop() }
    Write-Host 'PASS: occupied port fails before spawning services and preserves the existing listener.'

    $bothOwner = Start-TestLauncher 'Both'
    $bothSession = Wait-Session 'Both' $bothOwner
    if ((Get-Health $frontendPort).code -ne 0) { throw 'Combined startup failed.' }
    # A crashed service must take down the remaining service without a prompt.
    Stop-Process -Id $bothSession.frontend_pid -Force
    if (!$bothOwner.WaitForExit(10000)) { throw 'Combined launcher did not stop after service failure.' }
    Start-Sleep -Milliseconds 500
    Assert-PortFree $frontendPort
    Assert-PortFree $backendPort
    Write-Host 'PASS: combined startup works; service failure cleans both services and releases ports.'
}
finally {
    foreach ($process in $ownedLaunchers) {
        if (!$process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue }
    }
}
