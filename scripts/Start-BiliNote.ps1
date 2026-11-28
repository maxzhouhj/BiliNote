param(
    [ValidateSet('Both', 'Backend', 'Frontend')]
    [string]$Service = 'Both',
    [ValidateRange(0, 65535)]
    [int]$BackendPort = 0,
    [ValidateRange(0, 65535)]
    [int]$FrontendPort = 0,
    [switch]$NoBrowser,
    [switch]$NoPause
)

$ErrorActionPreference = 'Stop'
$projectDir = Split-Path -Parent $PSScriptRoot
$backendDir = Join-Path $projectDir 'backend'
$frontendDir = Join-Path $projectDir 'BillNote_frontend'
$runtimeDir = Join-Path $projectDir '.runtime'
$logDir = Join-Path $backendDir 'logs\launcher'
$profileDir = Join-Path $backendDir 'data\browser-profile'
$startBackend = $Service -ne 'Frontend'
$startFrontend = $Service -ne 'Backend'
$lockStreams = @()
$backend = $null
$frontend = $null
$ownsJob = $false
$exitCode = 0

function Wait-Endpoint([string]$Url, [System.Diagnostics.Process]$Process, [int]$Timeout = 120) {
    $deadline = [DateTime]::UtcNow.AddSeconds($Timeout)
    while ([DateTime]::UtcNow -lt $deadline) {
        if ($Process.HasExited) { throw "Service exited (code $($Process.ExitCode)). Check logs: $logDir" }
        try {
            $request = [System.Net.HttpWebRequest]::Create($Url)
            $request.Proxy = $null
            $request.Timeout = 1500
            $response = $request.GetResponse()
            $response.Close()
            return
        }
        catch [System.Net.WebException] { Start-Sleep -Milliseconds 300 }
    }
    throw "Startup timed out: $Url. Check logs: $logDir"
}

function Assert-PortAvailable([int]$Port) {
    $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
    try { $listener.Start() }
    catch { throw "Port $Port is already in use. Close the existing instance first." }
    finally { $listener.Stop() }
}

function Find-FFmpegDirectory {
    if ($env:FFMPEG_BIN_PATH) {
        $configured = $env:FFMPEG_BIN_PATH
        if (Test-Path -LiteralPath $configured -PathType Leaf) { $configured = Split-Path -Parent $configured }
        if (!(Test-Path -LiteralPath (Join-Path $configured 'ffmpeg.exe'))) {
            $configured = Join-Path $configured 'bin'
        }
        if (!(Test-Path -LiteralPath (Join-Path $configured 'ffmpeg.exe'))) {
            throw 'FFMPEG_BIN_PATH does not contain ffmpeg.exe. Point it to the FFmpeg bin directory.'
        }
        return $configured
    }
    $installed = Get-Command ffmpeg.exe -ErrorAction SilentlyContinue
    if ($installed) { return Split-Path -Parent $installed.Source }
    foreach ($candidate in @((Join-Path $env:SystemDrive 'ffmpeg\bin'), (Join-Path $backendDir 'bin\ffmpeg'))) {
        if (Test-Path -LiteralPath (Join-Path $candidate 'ffmpeg.exe')) { return $candidate }
    }
    throw 'FFmpeg is missing. Set FFMPEG_BIN_PATH in .env to a directory containing ffmpeg.exe and ffprobe.exe.'
}

try {
    $Host.UI.RawUI.WindowTitle = "BiliNote $Service - close this window to stop its services"
    foreach ($dir in @($runtimeDir, $logDir, $profileDir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    # Separate ownership locks allow standalone backend + frontend, while Both
    # acquires both locks and cannot duplicate either service.
    $services = @()
    if ($startBackend) { $services += 'backend' }
    if ($startFrontend) { $services += 'frontend' }
    foreach ($name in $services) {
        try {
            $lockStreams += [System.IO.File]::Open((Join-Path $runtimeDir "$name.lock"), 'OpenOrCreate', 'ReadWrite', 'None')
        }
        catch { throw "BiliNote $name is already running. Close its existing launcher before starting it again." }
    }

    $pythonCandidates = @((Join-Path $projectDir '.venv\Scripts\python.exe'), (Join-Path $backendDir '.venv\Scripts\python.exe'))
    $python = $pythonCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    $vite = Join-Path $frontendDir 'node_modules\vite\bin\vite.js'
    if (!$python) { throw 'Python environment missing. Create .venv at the project root or backend/.venv and install backend/requirements.txt.' }
    $node = $null
    if ($startFrontend) {
        $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
        if (!$nodeCommand) { throw 'Node.js is missing. Install Node.js and reopen this launcher.' }
        $node = $nodeCommand.Source
        if (!(Test-Path -LiteralPath $vite)) { throw 'Frontend dependencies missing. Run pnpm install --frozen-lockfile in BillNote_frontend.' }
    }

    # Parse dotenv comments and quotes using the backend's own library.
    $configJson = & $python (Join-Path $PSScriptRoot 'read_launch_config.py') $projectDir
    if ($LASTEXITCODE -ne 0) { throw 'Cannot read project configuration. Check the Python environment.' }
    $config = $configJson | ConvertFrom-Json
    foreach ($property in $config.PSObject.Properties) {
        [Environment]::SetEnvironmentVariable($property.Name, [string]$property.Value, 'Process')
    }
    if (!$BackendPort) { $BackendPort = if ($env:BACKEND_PORT) { [int]$env:BACKEND_PORT } else { 8483 } }
    if (!$FrontendPort) { $FrontendPort = if ($env:VITE_FRONTEND_PORT) { [int]$env:VITE_FRONTEND_PORT } else { 3015 } }
    if ($BackendPort -lt 1 -or $BackendPort -gt 65535 -or $FrontendPort -lt 1 -or $FrontendPort -gt 65535) {
        throw 'BACKEND_PORT and VITE_FRONTEND_PORT must be between 1 and 65535.'
    }
    if ($backendPort -eq $frontendPort) { throw 'Frontend and backend must use different ports.' }
    if ($startBackend) { Assert-PortAvailable $BackendPort }
    if ($startFrontend) { Assert-PortAvailable $FrontendPort }

    $env:BACKEND_PORT = [string]$backendPort
    $env:BACKEND_HOST = '127.0.0.1'
    $env:VITE_FRONTEND_PORT = [string]$frontendPort
    $backendOrigin = "http://127.0.0.1:$backendPort"
    $env:VITE_API_BASE_URL = "$backendOrigin/api"
    $env:VITE_SCREENSHOT_BASE_URL = "$backendOrigin/static/screenshots"
    $env:API_BASE_URL = 'http://127.0.0.1'
    $env:SCREENSHOT_BASE_URL = $env:VITE_SCREENSHOT_BASE_URL
    $env:PYTHONUNBUFFERED = '1'
    $env:PYTHONUTF8 = '1'
    # Keep stdlib temporary files (Cookie exports, Groq conversions) in the project.
    $tempDir = Join-Path $backendDir 'data\tmp'
    New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
    $env:TEMP = $tempDir
    $env:TMP = $tempDir
    $env:TMPDIR = $tempDir
    $env:HF_HOME = Join-Path $backendDir 'models\huggingface'
    $env:XDG_CACHE_HOME = Join-Path $backendDir 'data\cache'
    if ($startBackend) {
        $ffmpegDir = Find-FFmpegDirectory
        if (!(Test-Path -LiteralPath (Join-Path $ffmpegDir 'ffprobe.exe')) -and !(Get-Command ffprobe.exe -ErrorAction SilentlyContinue)) {
            throw "ffprobe.exe is missing. Install it alongside ffmpeg.exe in $ffmpegDir"
        }
        $env:FFMPEG_BIN_PATH = $ffmpegDir
        $env:PATH = "$ffmpegDir;$env:PATH"
    }

    Add-Type -Path (Join-Path $PSScriptRoot 'BiliNote.ProcessHost.cs')
    [BiliNoteProcessHost]::AttachLauncher()
    $ownsJob = $true
    $stamp = (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + "-$Service"
    $url = "http://127.0.0.1:$frontendPort"
    Write-Host "Starting BiliNote ($Service)..."
    Write-Host "Logs: $logDir"
    if ($startBackend) {
        $backend = [BiliNoteProcessHost]::Start($python, '-u main.py', $backendDir, (Join-Path $logDir "$stamp-backend"))
    }
    if ($startFrontend) {
        $frontend = [BiliNoteProcessHost]::Start($node, "`"$vite`" --host 127.0.0.1 --port $frontendPort --strictPort", $frontendDir, (Join-Path $logDir "$stamp-frontend"))
    }
    if ($backend) { Wait-Endpoint "$backendOrigin/api/sys_check" $backend }
    if ($frontend) { Wait-Endpoint $url $frontend }

    $browser = $null
    if ($startFrontend -and !$NoBrowser) {
        $browserCandidates = @(
            "${env:ProgramFiles}\Google\Chrome\Application\chrome.exe",
            "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
            "${env:ProgramFiles}\Microsoft\Edge\Application\msedge.exe",
            "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
        )
        $browserExe = $browserCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
        if (!$browserExe) { throw 'Install Microsoft Edge or Google Chrome to open the application window.' }
        $browserArgs = "--app=$url --user-data-dir=`"$profileDir`" --no-first-run --no-default-browser-check --disable-background-mode --edge-skip-compat-layer-relaunch"
        $browser = [BiliNoteProcessHost]::Start($browserExe, $browserArgs, $projectDir, $null)
    }
    $sessionFile = if ($Service -eq 'Both') { 'session.json' } else { "$($Service.ToLowerInvariant())-session.json" }
    @{
        service = $Service; launcher_pid = $PID
        backend_pid = if ($backend) { $backend.Id } else { $null }
        frontend_pid = if ($frontend) { $frontend.Id } else { $null }
        browser_pid = if ($browser) { $browser.Id } else { $null }
        url = if ($frontend) { $url } else { "$backendOrigin/api/sys_check" }
        backend_url = $backendOrigin; backend_working_directory = $backendDir
        python_executable = $python; ffmpeg_directory = $env:FFMPEG_BIN_PATH
        browser_profile = $profileDir; log_directory = $logDir
    } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $runtimeDir $sessionFile) -Encoding UTF8
    if ($frontend) { Write-Host "Frontend ready: $url" }
    if ($backend) { Write-Host "Backend ready: $backendOrigin" }
    if ($Service -eq 'Frontend') { Write-Host 'Start the backend separately to use API features.' }
    Write-Host 'Close the app window (X) or this launcher to stop the services started here.'
    Write-Host 'Cache files are preserved.'
    while ($true) {
        if ($browser -and $browser.HasExited) { break }
        if ($backend -and $backend.HasExited) { throw "Backend exited. Check logs: $logDir" }
        if ($frontend -and $frontend.HasExited) { throw "Frontend exited. Check logs: $logDir" }
        Start-Sleep -Milliseconds 300
    }
}
catch {
    $exitCode = 1
    Write-Host "BiliNote: $($_.Exception.Message)" -ForegroundColor Red
    if (!$NoPause) { Read-Host 'Press Enter to close' | Out-Null }
}
finally {
    foreach ($stream in $lockStreams) { $stream.Dispose() }
    if ($ownsJob) { [BiliNoteProcessHost]::StopAll([uint32]$exitCode) }
}
exit $exitCode
