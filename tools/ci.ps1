# اجرای همهٔ بررسی‌ها به‌صورت محلی (معادل CI)
#
#   pwsh -File tools/ci.ps1          # فقط تست‌های سرور و ماتریس سلامت
#   pwsh -File tools/ci.ps1 -Browser # + تست‌های مرورگری (نیازمند Chrome با پورت ۹۲۲۲)
#
param(
  [switch]$Browser
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root

Write-Host "`n── بررسی نحو فایل‌ها ──" -ForegroundColor Cyan
$files = Get-ChildItem -Recurse -Include *.js, *.mjs -Path server, public\js, tools, tests |
  Where-Object { $_.FullName -notmatch '\\node_modules\\' }
$bad = 0
foreach ($file in $files) {
  node --check $file.FullName 2>$null
  if ($LASTEXITCODE -ne 0) {
    Write-Host "  FAIL  $($file.FullName)" -ForegroundColor Red
    $bad++
  }
}
Write-Host "  $($files.Count - $bad)/$($files.Count) فایل سالم" -ForegroundColor Green

Write-Host "`n── تست‌های سرور ──" -ForegroundColor Cyan
npm test
if ($LASTEXITCODE -ne 0) { exit 1 }

Write-Host "`n── ماتریس سلامت ──" -ForegroundColor Cyan
node tools/smoke-check.mjs
if ($LASTEXITCODE -ne 0) { exit 1 }

if ($Browser) {
  Write-Host "`n── تست‌های مرورگری ──" -ForegroundColor Cyan
  foreach ($tool in @('ui-check', 'pages-check', 'flow-check', 'deep-check', 'standalone-check', 'palette-check')) {
    Write-Host "  › $tool"
    node "tools/$tool.mjs"
    if ($LASTEXITCODE -ne 0) { exit 1 }
  }
}

Write-Host "`n✅ همهٔ بررسی‌ها موفق بودند." -ForegroundColor Green
