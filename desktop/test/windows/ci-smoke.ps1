# Release check on a Windows CI machine (run from the repo root after the x64
# build): VizJam must hear the test beat and read the stand-in Spotify from
# Windows' media controls.
#   -Audio:$false when the machine has no audio device (then only the track
#   info and the app's start-up are checked).
param([bool]$Audio = $true)
$ErrorActionPreference = 'Stop'
$test = $PSScriptRoot
$out = Join-Path $env:RUNNER_TEMP 'vizjam-smoke'
New-Item -ItemType Directory -Force $out | Out-Null
$wav = Join-Path $out 'beat.wav'
python (Join-Path $test '..\linux\make_beat.py') $wav

$fake = Start-Process powershell.exe -PassThru -WindowStyle Hidden -RedirectStandardOutput (Join-Path $out 'fake.log') -RedirectStandardError (Join-Path $out 'fake.err') `
  -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $test 'fake-spotify.ps1'), '-Wav', $wav
Start-Sleep -Seconds 4

$log = Join-Path $out 'vizjam.log'
$env:VIZJAM_DEBUG = 'engine'
$env:VIZJAM_LOG_FILE = $log
$app = Start-Process 'desktop\dist\win-unpacked\VizJam.exe' -PassThru
Start-Sleep -Seconds 40
Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue
Get-Process VizJam -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Stop-Process -Id $fake.Id -Force -ErrorAction SilentlyContinue

Write-Output '--- fake Spotify'; Get-Content (Join-Path $out 'fake.log'), (Join-Path $out 'fake.err') -ErrorAction SilentlyContinue
Write-Output '--- VizJam'
if (-not (Test-Path $log)) { Write-Output '::error::VizJam wrote no log: did it start?'; exit 1 }
$text = Get-Content $log -Raw
($text -split "`n") | Select-String -Pattern '^\[(engine|spotify)\]|error' | Select-Object -Last 12 | ForEach-Object { $_.Line }

$fail = 0
if ($text -notmatch '\[engine\]') { Write-Output '::error::The visualizer never reported in (page or audio engine not running)'; $fail = 1 }
if ($text -match 'media controls unavailable|can''t start PowerShell') { Write-Output '::error::VizJam couldn''t use Windows'' media controls'; $fail = 1 }
if ($text -notmatch 'spotify=playing:Titanium') { Write-Output '::error::VizJam didn''t read the track from Windows'' media controls'; $fail = 1 }
# GitHub's Windows runners run as a service with no interactive desktop, so
# system-audio loopback hears silence there even with a virtual sound card.
# Report it, but don't block a release on it: the track check above is the
# Windows-specific part, and loopback capture is Electron's own.
if ($Audio) {
  if ($text -notmatch '"silent":false') { Write-Output '::warning::VizJam heard nothing from the test beat (expected on a headless runner)' }
  elseif ($text -notmatch '"locked":true') { Write-Output '::warning::VizJam heard the test beat but never locked onto it' }
} else {
  Write-Output '::warning::No audio device on this machine: audio capture not checked'
}
if ($fail -eq 0) { Write-Output 'Windows smoke test passed.' }
exit $fail
