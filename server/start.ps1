# 小账本后端一键启动脚本（带 --reload）
# 用法：  powershell -File .\start.ps1
# 可选参数：  -Port 8096  -NoReload
param(
    [int]$Port = 8096,
    [switch]$NoReload
)

$ErrorActionPreference = "Stop"
$ServerDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Python    = Join-Path $ServerDir ".venv\Scripts\python.exe"

if (-not (Test-Path $Python)) {
    Write-Error "未找到虚拟环境 Python：$Python（先运行 pnpm 或手动创建 .venv）"
    exit 1
}

# 若已有 8096 监听，提示但不强制杀
$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($listener) {
    Write-Warning "端口 $Port 已被占用（PID $($listener.OwningProcess)）。请关闭旧进程或换 -Port。"
    exit 1
}

$Args = @("-m", "uvicorn", "app.main:app",
          "--host", "127.0.0.1",
          "--port", $Port.ToString(),
          "--log-level", "info")
if (-not $NoReload) {
    $Args += "--reload"
}

Write-Host ""
Write-Host "==> 启动小账本后端 (reload: $($(-not $NoReload)))" -ForegroundColor Cyan
Write-Host "    cd  $ServerDir" -ForegroundColor DarkGray
Write-Host "    python $($Args -join ' ')" -ForegroundColor DarkGray
Write-Host ""

Push-Location $ServerDir
try {
    & $Python @Args
} finally {
    Pop-Location
}
