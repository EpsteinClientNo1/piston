# Sets up what Piston's desktop app needs on Windows and starts it.
# Run from the repo root:  npm run setup:win     (or: powershell -ExecutionPolicy Bypass -File scripts/windows.ps1)
#
# It installs Node.js LTS, Rust and the Visual Studio C++ Build Tools through winget if they are missing, then runs
# `npm install` and `npm run app`. WebView2 ships with Windows 10 and 11. The first build compiles Tauri and takes
# several minutes; later runs are quick. Not tested on a real Windows machine yet.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

function Have($cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }
$installed = $false

if (-not (Have winget)) {
  throw 'winget was not found. Install "App Installer" from the Microsoft Store, or install Node.js LTS, Rust (rustup) and the Visual Studio C++ Build Tools by hand: https://tauri.app/start/prerequisites/'
}

if (-not (Have node)) {
  Write-Host 'Installing Node.js LTS...'
  winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
  $installed = $true
}

$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$hasCpp = (Test-Path $vswhere) -and (& $vswhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)
if (-not $hasCpp) {
  Write-Host 'Installing the Visual Studio C++ Build Tools (this is large)...'
  winget install -e --id Microsoft.VisualStudio.2022.BuildTools --accept-package-agreements --accept-source-agreements --override '--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended'
  $installed = $true
}

if (-not (Have cargo)) {
  Write-Host 'Installing Rust...'
  winget install -e --id Rustlang.Rustup --accept-package-agreements --accept-source-agreements
  $installed = $true
}

if ($installed) {
  Write-Host ''
  Write-Host 'Tools were just installed. Close this terminal, open a new one in this folder and run `npm run setup:win` again so the new tools are on PATH.'
  exit 0
}

rustup default stable-msvc
npm install
npm run app
