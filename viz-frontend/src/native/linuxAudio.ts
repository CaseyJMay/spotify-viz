// Linux desktop app: system audio.
//
// The desktop shell answers getDisplayMedia() with Chromium's loopback, which
// records the monitor of the current output device (PulseAudio / PipeWire).
// Voice-call processing must be off: Chromium's automatic gain control would
// otherwise turn the monitor's volume down until the music is near silence.
export async function openLinuxSystemAudio(): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: {
      systemAudio: "include",
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    } as MediaTrackConstraints,
  });
  // The shell hands over VizJam's own window as the (unused) video source.
  stream.getVideoTracks().forEach((t) => t.stop());
  return stream;
}
