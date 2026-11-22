# HospitalOS Windows smoke test: runs the real .bat scripts on Windows against a managed
# PostgreSQL cluster created by setup (initdb + pg_ctl), in an install folder whose path contains
# spaces. Used by the windows CI job; an operator can run it by hand on a Windows 10/11 PC.
#
# Needs: `npm ci` and `npm run build` done in the repository, Node 24 on PATH, and PostgreSQL 17
# binaries (initdb, pg_ctl, pg_dump, pg_restore, psql) in $env:PGBIN (GitHub's Windows images
# provide this) or passed with -PgBin.
#
# It never touches an existing HospitalOS installation or any other PostgreSQL: everything lives in
# a fresh folder under $env:RUNNER_TEMP / $env:TEMP, on its own ports, and is removed at the end.
param(
  [string]$PgBin = $env:PGBIN,
  [int]$AppPort = 18180,
  [int]$PgPort = 15499,
  [switch]$Keep
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$base = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
$root = Join-Path $base ("Hospital OS smoke " + [guid]::NewGuid().ToString('N').Substring(0, 8))
$script:pass = 0
$script:fail = 0
function Ok([string]$m) { $script:pass++; Write-Host "  PASS  $m" }
function Bad([string]$m) { $script:fail++; Write-Host "  FAIL  $m" }
function Check([string]$m, [bool]$c) { if ($c) { Ok $m } else { Bad $m } }

if (-not $PgBin -or -not (Test-Path (Join-Path $PgBin 'initdb.exe'))) {
  throw "PostgreSQL binaries not found. Pass -PgBin or set PGBIN (folder with initdb.exe)."
}
if (-not (Test-Path (Join-Path $repo 'apps\api\dist\ops\hosctl.js'))) { throw 'run npm run build first' }

Write-Host "== install layout: $root"
New-Item -ItemType Directory -Force -Path (Join-Path $root 'app'), (Join-Path $root 'runtime\node') | Out-Null
Copy-Item -Recurse (Join-Path $repo 'apps\api\dist') (Join-Path $root 'app\server')
Copy-Item -Recurse (Join-Path $repo 'apps\web\dist') (Join-Path $root 'app\web')
Copy-Item (Join-Path $repo 'packaging\windows\*.bat') $root
Copy-Item (Get-Command node).Source (Join-Path $root 'runtime\node\node.exe')
$env:HOS_PG_BIN = $PgBin

function Bat([string]$name, [string[]]$batArgs, [int]$timeoutSeconds = 300) {
  # `pause` in the wrappers reads one line from stdin: feed it so nothing waits.
  $log = Join-Path $base ("hos-" + $name + "-" + [guid]::NewGuid().ToString('N').Substring(0, 6) + '.log')
  $argLine = ($batArgs | ForEach-Object { '"' + $_ + '"' }) -join ' '
  $p = Start-Process -FilePath 'cmd.exe' -ArgumentList "/c echo.| `"$(Join-Path $root $name)`" $argLine > `"$log`" 2>&1" -NoNewWindow -PassThru
  # A stuck script must never hang the whole test: stop it and show what it printed.
  $p | Wait-Process -Timeout $timeoutSeconds -ErrorAction SilentlyContinue
  $text = if (Test-Path $log) { Get-Content -Raw $log } else { '' }
  if (-not $p.HasExited) {
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    Write-Host "----- $name timed out after $timeoutSeconds s; its output:"
    Write-Host $text
    return [pscustomobject]@{ Code = -1; Text = $text }
  }
  return [pscustomobject]@{ Code = $p.ExitCode; Text = $text }
}
function OwnerSql([string]$q) {
  $conf = Get-Content (Join-Path $root 'config\hospitalos.env')
  $pw = ($conf | Where-Object { $_ -like 'HOS_OWNER_PASSWORD=*' }) -replace '^HOS_OWNER_PASSWORD=', ''
  $env:PGPASSWORD = $pw
  try { return (& (Join-Path $PgBin 'psql.exe') -tA -h 127.0.0.1 -p $PgPort -U hos_owner -d hospitalos_demo -c $q).Trim() }
  finally { Remove-Item Env:PGPASSWORD }
}

try {
  Write-Host '== setup.bat (demo mode, managed PostgreSQL cluster)'
  $r = Bat 'setup.bat' @('--port', "$AppPort", '--pg-port', "$PgPort")
  Check 'setup.bat completed' ($r.Code -eq 0)
  Write-Host '----- setup.bat output:'
  Write-Host $r.Text
  Check 'PostgreSQL cluster created' ($r.Text -match 'PostgreSQL cluster created')
  Check 'database provisioned' ($r.Text -match 'Database hospitalos_demo: created')
  Check 'settings file created' (Test-Path (Join-Path $root 'config\hospitalos.env'))
  $acl = (icacls (Join-Path $root 'config')) -join "`n"
  Check 'config folder has no inherited access' (-not ($acl -match '\(I\)'))
  $hba = Get-Content -Raw (Join-Path $root 'data\pgdata\pg_hba.conf')
  Check 'PostgreSQL accepts loopback only' (($hba -match '127\.0\.0\.1/32') -and -not ($hba -match '0\.0\.0\.0'))
  Check 'demo accounts created' ((OwnerSql 'select count(*) from users where is_demo') -eq '11')
  $before = Get-FileHash (Join-Path $root 'config\hospitalos.env')
  $r = Bat 'setup.bat' @()
  Check 'setup.bat is re-runnable' ($r.Code -eq 0)
  Check 'existing settings never overwritten' ((Get-FileHash (Join-Path $root 'config\hospitalos.env')).Hash -eq $before.Hash)

  Write-Host '== run.bat'
  $r = Bat 'run.bat' @('--no-browser')
  Check 'run.bat started HospitalOS' ($r.Code -eq 0)
  if ($r.Code -ne 0) { Write-Host $r.Text; Get-Content -ErrorAction SilentlyContinue (Join-Path $root 'data\logs\server-console.log') | Select-Object -Last 40 }
  $r = Bat 'run.bat' @('--no-browser')
  Check 'second run.bat refused (no duplicate instance)' ($r.Text -match 'already running')
  $listen = @(Get-NetTCPConnection -State Listen -LocalPort $AppPort -ErrorAction SilentlyContinue)
  Check 'one listener on the application port' ($listen.Count -ge 1)
  $web = Invoke-WebRequest -UseBasicParsing "http://localhost:$AppPort/"
  Check 'browser app served' ($web.StatusCode -eq 200 -and $web.Content -match 'id="root"')
  $api = try { (Invoke-WebRequest -UseBasicParsing "http://localhost:$AppPort/api/v1/patients").StatusCode } catch { [int]$_.Exception.Response.StatusCode }
  Check 'API refuses anonymous access' ($api -eq 401)
  $r = Bat 'health-check.bat' @()
  Check 'health-check.bat passes' ($r.Code -eq 0)
  if ($r.Code -ne 0) { Write-Host $r.Text }

  Write-Host '== backup.bat and restore drill'
  $r = Bat 'backup.bat' @('--scheduled')
  Check 'backup.bat created and verified a backup' ($r.Code -eq 0 -and $r.Text -match 'Verified')
  if ($r.Code -ne 0) { Write-Host $r.Text }
  $dump = Get-ChildItem (Join-Path $root 'data\backups') -Filter '*.dump' | Select-Object -First 1
  Check 'checksum sidecar written' (Test-Path ($dump.FullName + '.sha256'))
  $vr = & (Join-Path $root 'runtime\node\node.exe') (Join-Path $root 'app\server\ops\hosctl.js') verify-restore $dump.FullName 2>&1
  Check 'restore drill into an isolated database' ($LASTEXITCODE -eq 0)
  if ($LASTEXITCODE -ne 0) { Write-Host ($vr -join "`n") }

  Write-Host '== stop.bat, restore.bat, restart'
  $r = Bat 'stop.bat' @()
  Check 'stop.bat' ($r.Code -eq 0 -and $r.Text -match 'PostgreSQL stopped \(data kept\)')
  Start-Sleep -Seconds 2
  Check 'application port released' (@(Get-NetTCPConnection -State Listen -LocalPort $AppPort -ErrorAction SilentlyContinue).Count -eq 0)
  Check 'database files kept' (Test-Path (Join-Path $root 'data\pgdata\PG_VERSION'))
  $hosctl = Join-Path $root 'app\server\ops\hosctl.js'
  $node = Join-Path $root 'runtime\node\node.exe'
  $wrong = & $node $hosctl restore $dump.FullName --confirm wrong-name 2>&1
  Check 'restore refuses without the right confirmation' ((($wrong -join "`n") -match 'cancelled'))
  $ok = & $node $hosctl restore $dump.FullName --confirm hospitalos_demo 2>&1
  Check 'restore completed and kept the previous database' ($LASTEXITCODE -eq 0 -and (($ok -join "`n") -match 'Previous database kept as'))
  $r = Bat 'run.bat' @('--no-browser')
  Check 'restarts after restore' ($r.Code -eq 0)
  Check 'data present after restart' ((OwnerSql 'select count(*) from users where is_demo') -eq '11')
  $r = Bat 'stop.bat' @()
  Check 'final stop' ($r.Code -eq 0)
}
finally {
  & (Join-Path $root 'runtime\node\node.exe') (Join-Path $root 'app\server\ops\hosctl.js') stop *> $null
  if (-not $Keep) { Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $root }
}
Write-Host "== $($script:pass) passed, $($script:fail) failed"
if ($script:fail -gt 0) { exit 1 }
