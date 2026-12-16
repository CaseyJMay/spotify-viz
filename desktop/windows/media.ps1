# VizJam's link to Windows' media controls (the same ones the volume flyout
# and the lock screen show). Spotify, and most browsers playing the Spotify
# web player, report the current track there with its artwork, and accept
# play/pause/skip.
#
# Runs as one long-lived Windows PowerShell 5.1 process (built into Windows
# 10 and 11). The app writes one command per line on stdin and reads one line
# of JSON back on stdout for each:
#   read                      -> the current track (see spotify-windows.cjs)
#   playpause | next | previous -> {"ok":true|false}
#   quit                      -> exits
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

function Reply($value) {
  [Console]::Out.WriteLine(($value | ConvertTo-Json -Compress -Depth 3))
  [Console]::Out.Flush()
}

try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
} catch {
  Reply @{ fatal = "media controls unavailable: $($_.Exception.Message)" }
  exit 1
}

# WinRT async calls, awaited through .NET tasks.
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Await($operation, [Type]$resultType) {
  $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
  if (-not $task.Wait(4000)) { throw 'timed out' }
  $task.Result
}

$Manager = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
$Properties = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
$manager = Await ($Manager::RequestAsync()) $Manager

# Spotify's own session first (the desktop app, from spotify.com or the
# Microsoft Store), then a browser tab playing open.spotify.com (its title
# can't be told apart, so: the session Windows calls current), then whatever
# is playing at all.
function Find-Session {
  $sessions = @($manager.GetSessions())
  $spotify = $sessions | Where-Object { $_.SourceAppUserModelId -match 'spotify' } | Select-Object -First 1
  if ($spotify) { return $spotify }
  $current = $manager.GetCurrentSession()
  if ($current) { return $current }
  $sessions | Where-Object { $_.GetPlaybackInfo().PlaybackStatus -eq 'Playing' } | Select-Object -First 1
}

# Artwork is read once per track and kept as a data URL.
$art = @{ key = ''; url = $null }
function Read-Artwork($props, [string]$key) {
  if ($art.key -eq $key) { return $art.url }
  $url = $null
  try {
    if ($props.Thumbnail) {
      $stream = Await ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
      $size = [uint32]$stream.Size
      if ($size -gt 0 -and $size -lt 4MB) {
        $reader = [Windows.Storage.Streams.DataReader]::new($stream.GetInputStreamAt(0))
        $null = Await ($reader.LoadAsync($size)) ([uint32])
        $bytes = New-Object byte[] $size
        $reader.ReadBytes($bytes)
        $type = if ($stream.ContentType) { $stream.ContentType } else { 'image/jpeg' }
        $url = "data:$type;base64," + [Convert]::ToBase64String($bytes)
        $reader.Dispose()
      }
      $stream.Dispose()
    }
  } catch { $url = $null }
  $art.key = $key
  $art.url = $url
  $url
}

function Read-Track {
  $session = Find-Session
  if (-not $session) { return @{ state = 'not-running' } }
  $status = [string]$session.GetPlaybackInfo().PlaybackStatus
  $state = switch ($status) { 'Playing' { 'playing' } 'Paused' { 'paused' } default { 'stopped' } }
  $props = Await ($session.TryGetMediaPropertiesAsync()) $Properties
  if (-not $props -or -not $props.Title) { return @{ state = $state } }
  $timeline = $session.GetTimelineProperties()
  $duration = ($timeline.EndTime - $timeline.StartTime).TotalSeconds
  $position = ($timeline.Position - $timeline.StartTime).TotalSeconds
  # Windows keeps the position from the player's last report; move it on.
  if ($state -eq 'playing' -and $timeline.LastUpdatedTime.Year -gt 2000) {
    $position += ([DateTimeOffset]::Now - $timeline.LastUpdatedTime).TotalSeconds
  }
  $key = "$($props.Title)|$($props.Artist)|$($props.AlbumTitle)"
  $track = @{
    state = $state
    source = $session.SourceAppUserModelId
    title = $props.Title
    artist = $props.Artist
    album = $props.AlbumTitle
    artworkUrl = Read-Artwork $props $key
  }
  if ($duration -gt 0) {
    $track.duration = [math]::Round($duration, 3)
    $track.position = [math]::Round([math]::Min([math]::Max($position, 0), $duration), 3)
  }
  $track
}

function Send-Control([string]$action) {
  $session = Find-Session
  if (-not $session) { return @{ ok = $false } }
  $op = switch ($action) {
    'playpause' { $session.TryTogglePlayPauseAsync() }
    'next' { $session.TrySkipNextAsync() }
    'previous' { $session.TrySkipPreviousAsync() }
  }
  @{ ok = [bool](Await $op ([bool])) }
}

Reply @{ ready = $true }
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line -or $line -eq 'quit') { break }
  try {
    switch ($line.Trim()) {
      'read' { Reply (Read-Track) }
      { $_ -in 'playpause', 'next', 'previous' } { Reply (Send-Control $_) }
      default { Reply @{ error = "unknown command: $line" } }
    }
  } catch {
    Reply @{ error = $_.Exception.Message }
  }
}
