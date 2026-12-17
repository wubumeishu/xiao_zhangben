# Xiao-Zhangben full acceptance script (run all gates with one command)
# Usage: powershell -ExecutionPolicy Bypass -File .\verify.ps1
# Exit 0 when all gates pass; exit 1 otherwise.

# Keep this file ASCII-only: PowerShell 5.1 reads BOM-less files as ANSI,
# and non-ASCII text corrupts parsing on some systems.

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$failures = New-Object System.Collections.ArrayList

function Invoke-Step([string]$name, [string]$cmd) {
    Write-Host ""
    Write-Host ("==> " + $name) -ForegroundColor Cyan
    cmd /c $cmd 2>&1 | ForEach-Object { Write-Host $_ }
    if ($LASTEXITCODE -ne 0) {
        Write-Host ("    [FAIL] " + $name + " (exit " + $LASTEXITCODE + ")") -ForegroundColor Red
        [void]$failures.Add($name)
    } else {
        Write-Host ("    [OK] " + $name) -ForegroundColor Green
    }
}

# 1. backend pytest (all)
Invoke-Step "backend pytest" "python -m pytest server/tests -q"

# 2. miniapp lint (0 errors; existing warnings do not block)
Invoke-Step "miniapp lint" "cd /d miniapp && pnpm lint"

# 3. miniapp weixin build
Invoke-Step "miniapp build:mp-weixin" "cd /d miniapp && pnpm build:mp-weixin"

# 4. package size red lines: main < 1800 KB, subpackage < 2048 KB
Write-Host ""
Write-Host "==> package size red lines" -ForegroundColor Cyan
$dist = Join-Path $root "miniapp\dist\build\mp-weixin"
if (-not (Test-Path $dist)) {
    Write-Host "    [FAIL] build output not found: " + $dist -ForegroundColor Red
    [void]$failures.Add("package size red lines")
} else {
    $all = (Get-ChildItem $dist -Recurse -File | Measure-Object Length -Sum).Sum
    $subDir = Join-Path $dist "pages-tools"
    $sub = 0
    if (Test-Path $subDir) { $sub = (Get-ChildItem $subDir -Recurse -File | Measure-Object Length -Sum).Sum }
    $mainKb = [math]::Round(($all - $sub) / 1KB, 1)
    $subKb = [math]::Round($sub / 1KB, 1)
    Write-Host ("    main " + $mainKb + " KB, sub " + $subKb + " KB")
    if ($mainKb -ge 1800 -or $subKb -ge 2048) {
        Write-Host "    [FAIL] size red line exceeded" -ForegroundColor Red
        [void]$failures.Add("package size red lines")
    } else {
        Write-Host "    [OK] package size red lines" -ForegroundColor Green
    }
}

# 5. client/ admin/ must stay untouched vs backup-before-mp-weixin
Write-Host ""
Write-Host "==> client/admin zero-diff red line" -ForegroundColor Cyan
$cOut = cmd /c "git diff --stat backup-before-mp-weixin -- client/" 2>&1 | Out-String
$aOut = cmd /c "git diff --stat backup-before-mp-weixin -- admin/" 2>&1 | Out-String
$cClean = ($cOut.Trim().Length -eq 0)
$aClean = ($aOut.Trim().Length -eq 0)
if (-not ($cClean -and $aClean)) {
    Write-Host "    [FAIL] client/admin has diffs" -ForegroundColor Red
    [void]$failures.Add("client/admin zero-diff red line")
} else {
    Write-Host "    [OK] client/admin zero-diff red line" -ForegroundColor Green
}

if ($failures.Count -gt 0) {
    Write-Host ""
    Write-Host ("FAILED: " + ($failures -join ", ")) -ForegroundColor Red
    exit 1
}
Write-Host ""
Write-Host "ALL GATES PASSED" -ForegroundColor Green
exit 0
