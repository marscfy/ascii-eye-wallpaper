<#
.SYNOPSIS
    Packages and sets up the ASCII Eye Live Wallpaper for Windows 10 / 11
    (compatible with Lively Wallpaper and Wallpaper Engine).

.PARAMETER InstallLively
    Install Lively Wallpaper automatically via winget if it is not already installed.

.PARAMETER Preview
    Open the interactive WebGL2 live wallpaper immediately in your default browser.

.EXAMPLE
    .\windows\install_windows.ps1
    .\windows\install_windows.ps1 -InstallLively
    .\windows\install_windows.ps1 -Preview
#>
param(
    [switch]$InstallLively,
    [switch]$Preview
)

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$WebDir = Join-Path $Root "web"
$BuildDir = Join-Path $Root "build"
$ZipPath = Join-Path $BuildDir "ascii-eye-wallpaper-windows.zip"
$IndexHtml = Join-Path $WebDir "index.html"

if (-not (Test-Path $IndexHtml)) {
    Write-Error "Missing web wallpaper files at $WebDir"
    exit 1
}

if ($Preview) {
    Write-Host "[preview] Opening $IndexHtml in default browser..." -ForegroundColor Cyan
    Start-Process $IndexHtml
    exit 0
}

if (-not (Test-Path $BuildDir)) {
    New-Item -ItemType Directory -Path $BuildDir | Out-Null
}
if (Test-Path $ZipPath) {
    Remove-Item $ZipPath -Force
}

Write-Host "[windows] Packaging self-contained Lively / Wallpaper Engine archive..." -ForegroundColor Cyan
Compress-Archive -Path (Join-Path $WebDir "*") -DestinationPath $ZipPath -CompressionLevel Optimal
$SizeMB = [Math]::Round((Get-Item $ZipPath).Length / 1MB, 2)
Write-Host "[windows] Created: $ZipPath ($SizeMB MB)" -ForegroundColor Green

if ($InstallLively) {
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        Write-Host "[windows] Installing Lively Wallpaper via winget..." -ForegroundColor Cyan
        winget install --id rocksdanister.LivelyWallpaper -e --accept-source-agreements --accept-package-agreements
    } else {
        Write-Warning "winget not found. Download Lively Wallpaper from https://www.rocksdanister.com/lively/ or Microsoft Store."
    }
}

$LivelyCu = @(
    (Join-Path $env:LOCALAPPDATA "Programs\Lively Wallpaper\Livelycu.exe"),
    (Join-Path $env:ProgramFiles "Lively Wallpaper\Livelycu.exe")
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($LivelyCu) {
    Write-Host "[windows] Found Lively Wallpaper CLI at $LivelyCu" -ForegroundColor Green
    Write-Host "[windows] Applying wallpaper via Lively Wallpaper..." -ForegroundColor Cyan
    & $LivelyCu setwp --file $IndexHtml
    Write-Host "[windows] Done! Tip: Enable mouse/click interaction in Lively Settings -> Wallpaper -> Mouse/Keyboard Input." -ForegroundColor Green
} else {
    Write-Host ""
    Write-Host "Next steps to set as your Windows live wallpaper:" -ForegroundColor Yellow
    Write-Host "  Option A — Lively Wallpaper (Free & Open Source):"
    Write-Host "    1. Install Lively Wallpaper:"
    Write-Host "         winget install --id rocksdanister.LivelyWallpaper -e"
    Write-Host "    2. Open Lively Wallpaper -> click '+' (Add Wallpaper) -> drag & drop:"
    Write-Host "         $ZipPath"
    Write-Host "       (or browse directly to $IndexHtml)"
    Write-Host ""
    Write-Host "  Option B — Wallpaper Engine (Steam):"
    Write-Host "    1. Open Wallpaper Engine -> Wallpaper Editor -> Create Wallpaper / Open from File"
    Write-Host "    2. Select: $IndexHtml"
    Write-Host ""
    Write-Host "  Instant browser preview:"
    Write-Host "    .\windows\install_windows.ps1 -Preview"
}
