# Stand-in for Spotify on a Windows CI machine: plays the test beat on a loop
# through Windows' own media player and tells Windows' media controls it's
# "Titanium" by David Guetta, the way Spotify reports its track.
param([string]$Wav, [int]$Seconds = 120)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Playback.MediaPlayer, Windows.Media.Playback, ContentType = WindowsRuntime]
$null = [Windows.Media.Core.MediaSource, Windows.Media.Core, ContentType = WindowsRuntime]
$player = [Windows.Media.Playback.MediaPlayer]::new()
$player.IsLoopingEnabled = $true
$smtc = $player.SystemMediaTransportControls
$player.CommandManager.IsEnabled = $false
$smtc.IsEnabled = $true
$smtc.IsPlayEnabled = $true
$smtc.IsPauseEnabled = $true
$smtc.IsNextEnabled = $true
$updater = $smtc.DisplayUpdater
$updater.Type = [Windows.Media.MediaPlaybackType]::Music
$updater.MusicProperties.Title = 'Titanium'
$updater.MusicProperties.Artist = 'David Guetta'
$updater.MusicProperties.AlbumTitle = 'Nothing but the Beat'
$updater.Update()
$player.Source = [Windows.Media.Core.MediaSource]::CreateFromUri([Uri]::new((Resolve-Path $Wav).Path))
$player.Play()
$smtc.PlaybackStatus = [Windows.Media.MediaPlaybackStatus]::Playing
Write-Output "fake Spotify: playing $Wav"
Start-Sleep -Seconds $Seconds
