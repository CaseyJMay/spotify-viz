import { useCallback, useEffect, useState } from "react";
import { Song } from "../types";
import { getBridge, NativeControl, NativeTrack } from "../native/bridge";

const emptySong: Song = {
  title: "Nothing playing",
  artists: "Press play in Spotify",
  album_cover: "",
  progress: -1,
  is_playing: false,
};

export function toSong(track: NativeTrack): Song {
  if (track.error === "not-authorized") {
    return {
      ...emptySong,
      title: "Can't see Spotify",
      artists: "Allow VizJam in System Settings › Privacy & Security › Automation",
    };
  }
  if (!track.title) return emptySong;
  const progress =
    track.duration && track.position !== undefined
      ? Math.min(1, Math.max(0, track.position / track.duration))
      : -1;
  return {
    title: track.title,
    artists: track.artist || "Unknown Artist",
    album_cover: track.artworkUrl || "",
    progress,
    is_playing: track.state === "playing",
    duration: track.duration,
    album: track.album,
    id: track.id,
    position: track.position,
  };
}

/**
 * Track info and playback controls from the desktop app, which reads them
 * straight from Spotify. `available` is false in a normal browser.
 */
export function useNativeTrack() {
  const bridge = getBridge();
  const [song, setSong] = useState<Song>(emptySong);
  const [state, setState] = useState<NativeTrack["state"]>("not-running");

  useEffect(() => {
    if (!bridge) return;
    return bridge.onTrack((track) => {
      setState(track.state);
      setSong(toSong(track));
    });
  }, [bridge]);

  const control = useCallback(
    (action: NativeControl) => {
      bridge?.control(action).catch(() => {});
    },
    [bridge]
  );

  return {
    available: bridge !== null,
    spotifyRunning: state !== "not-running",
    song,
    isPlaying: state === "playing",
    control,
  };
}
