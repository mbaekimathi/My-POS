$ErrorActionPreference = "Stop"

function Test-LocalPort {
    param([int]$Port)

    return [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -First 1)
}

function Wait-LocalPort {
    param(
        [int]$Port,
        [int]$Seconds = 30
    )

    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        if (Test-LocalPort $Port) { return $true }
        Start-Sleep -Milliseconds 500
    }

    return $false
}

function Get-DotEnvValue {
    param(
        [string]$Path,
        [string]$Name,
        [string]$Default
    )

    if (-not (Test-Path $Path)) { return $Default }

    $line = Get-Content $Path |
        Where-Object { $_ -match "^\s*$Name\s*=" } |
        Select-Object -First 1

    if (-not $line) { return $Default }

    $value = ($line -replace "^\s*$Name\s*=", "") -replace "\s+#.*$", ""
    $value = $value.Trim().Trim('"').Trim("'")
    if ([string]::IsNullOrWhiteSpace($value)) { return $Default }

    return $value
}

function Stop-ProcessTree {
    param([System.Diagnostics.Process]$Process)

    if ($null -ne $Process -and -not $Process.HasExited) {
        taskkill /PID $Process.Id /T /F 2>$null | Out-Null
    }
}

function Get-PortListener {
    param([int]$Port)

    $listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -First 1

    if (-not $listener) { return $null }

    $process = Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue
    $processInfo = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)" -ErrorAction SilentlyContinue

    [pscustomobject]@{
        Port = $Port
        Pid = $listener.OwningProcess
        Name = if ($process) { $process.ProcessName } else { "unknown" }
        CommandLine = if ($processInfo) { $processInfo.CommandLine } else { "" }
    }
}

$root = Split-Path -Parent $PSCommandPath
$backendDir = Join-Path $root "backend"
$frontendDir = Join-Path $root "frontend"
$python = Join-Path $backendDir "venv\Scripts\python.exe"
$envFile = Join-Path $backendDir ".env"

$frontendUrl = "http://127.0.0.1:5173"
$backendUrl = "http://127.0.0.1:8000"

$dbEngine = (Get-DotEnvValue $envFile "DB_ENGINE" "mysql").ToLowerInvariant()
$dbHost = Get-DotEnvValue $envFile "DB_HOST" "127.0.0.1"
$dbPort = 3306
try {
    $dbPort = [int](Get-DotEnvValue $envFile "DB_PORT" "3306")
}
catch {
    $dbPort = 3306
}

if (-not (Test-Path $python)) {
    Write-Host "Backend virtual environment not found: $backendDir\venv" -ForegroundColor Red
    exit 1
}

if (-not (Test-Path (Join-Path $frontendDir "node_modules"))) {
    Write-Host "Frontend dependencies not found. Run 'npm install' in $frontendDir" -ForegroundColor Red
    exit 1
}

$backendListener = Get-PortListener 8000
$frontendListener = Get-PortListener 5173

$backendIsApp = $backendListener -and
    ($backendListener.CommandLine -match "manage\.py.*runserver|serve\.py|waitress")
$frontendIsApp = $frontendListener -and
    ($frontendListener.CommandLine -match "vite")

$conflicts = @(
    if ($backendListener -and -not $backendIsApp) { $backendListener }
    if ($frontendListener -and -not $frontendIsApp) { $frontendListener }
)
if ($conflicts) {
    Write-Host "Cannot start MY-ACCOUNTANT because required ports are already in use:" -ForegroundColor Yellow
    foreach ($conflict in $conflicts) {
        Write-Host "  Port $($conflict.Port): $($conflict.Name) (PID $($conflict.Pid))"
        Write-Host "  Stop it with: taskkill /PID $($conflict.Pid) /T /F"
    }
    exit 1
}

if ($dbEngine -eq "sqlite") {
    Write-Host "Database: SQLite"
}
elseif (@("127.0.0.1", "localhost", "::1") -contains $dbHost.ToLowerInvariant()) {
    if (Test-LocalPort $dbPort) {
        Write-Host "Database: already running on ${dbHost}:$dbPort"
    }
    else {
        $mysqld = "C:\xampp\mysql\bin\mysqld.exe"
        $myini = "C:\xampp\mysql\bin\my.ini"

        if (-not (Test-Path $mysqld)) {
            Write-Host "No database is listening on port $dbPort, and XAMPP mysqld was not found at $mysqld" -ForegroundColor Red
            exit 1
        }

        Write-Host "Database: starting XAMPP MariaDB/MySQL..."
        Start-Process `
            -FilePath $mysqld `
            -ArgumentList @("--defaults-file=`"$myini`"", "--standalone") `
            -WorkingDirectory (Split-Path $mysqld) `
            -WindowStyle Hidden

        if (-not (Wait-LocalPort $dbPort 30)) {
            Write-Host "MariaDB/MySQL did not start listening on port $dbPort." -ForegroundColor Red
            exit 1
        }
    }
}
else {
    Write-Host "Database: using configured $dbEngine database at ${dbHost}:$dbPort"
}

if ($backendIsApp -and $frontendIsApp) {
    Write-Host "MY-ACCOUNTANT is already running."
    Write-Host "Opening $frontendUrl"
    Start-Process $frontendUrl
    exit 0
}

Write-Host "Starting MY-ACCOUNTANT..."
Write-Host "App:  $frontendUrl"
Write-Host "API:  $backendUrl"
Write-Host ""

Push-Location $backendDir
try {
    & $python manage.py migrate
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
finally {
    Pop-Location
}

$backend = $null
$frontend = $null

try {
    if ($backendIsApp) {
        Write-Host "Backend: already running on :8000"
    }
    else {
        # Waitress thread pool — concurrent tills on the LAN. runserver
        # --nothreading serialised every request (one report blocked all
        # devices); threads runserver pays a fresh MySQL handshake per
        # connection. Waitress threads persist, so DB connections stay warm.
        $backend = Start-Process `
            -FilePath $python `
            -ArgumentList @("serve.py") `
            -WorkingDirectory $backendDir `
            -NoNewWindow `
            -PassThru

        if (-not (Wait-LocalPort 8000 20)) {
            throw "Django backend did not start listening on port 8000."
        }
    }

    if ($frontendIsApp) {
        Write-Host "Frontend: already running on :5173"
    }
    else {
        # --host (0.0.0.0) so tills on other devices can load the app over
        # the LAN — the frontend auto-points the API at the same hostname.
        $frontend = Start-Process `
            -FilePath "cmd.exe" `
            -ArgumentList @("/c", "npm run dev -- --host") `
            -WorkingDirectory $frontendDir `
            -NoNewWindow `
            -PassThru

        if (-not (Wait-LocalPort 5173 30)) {
            throw "Vite frontend did not start listening on port 5173."
        }
    }

    Start-Process $frontendUrl

    Write-Host ""
    Write-Host "MY-ACCOUNTANT is ready: $frontendUrl" -ForegroundColor Green
    Write-Host "Press Ctrl+C to stop the processes started here. The database stays running."

    while (($backend -and -not $backend.HasExited) -or
           ($frontend -and -not $frontend.HasExited)) {
        Start-Sleep -Milliseconds 500
    }
}
finally {
    Stop-ProcessTree $frontend
    Stop-ProcessTree $backend
}
