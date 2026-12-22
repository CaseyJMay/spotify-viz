// Live video for a TV. The desktop app draws the full-screen scene in a hidden
// window; this page (which already hears the music) sends that picture and the
// sound to the TV over WebRTC, on the home network only. TVs are slow at
// drawing but have dedicated hardware for playing video, so it stays sharp and
// smooth, and picture and sound share one stream and stay together.
import { desktopPlatform, getBridge } from "./bridge";
import { openLinuxSystemAudio } from "./linuxAudio";

const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 60;
const MAX_KBPS = 30000; // home Wi-Fi has room, and dark gradients need it
const START_KBPS = 14000;
// The scene is drawn a moment after the sound it reacts to. Hold the sound
// back by the same amount, so a beat is seen and heard together.
const SOUND_DELAY = 0.05;
const SOUND_KBPS = 510; // the most Opus takes: music for a TV's speakers, on home Wi-Fi

// What the visuals listen to. Only used here to know when capture changes.
let analysed: MediaStream | null = null;
let audio: { context: AudioContext; input: DelayNode; source: MediaStreamAudioSourceNode | null; stream: MediaStream | null; track: MediaStreamTrack } | null = null;
let picture: { source: string; stream: Promise<MediaStream> } | null = null;
const sessions = new Map<string, RTCPeerConnection>();

/**
 * The computer's sound as it is: stereo and untouched. The visuals' own capture
 * is mono with a browser's voice-call processing (echo and noise removal,
 * automatic volume), which their beat detection was tuned on but which makes
 * music sound squashed.
 */
async function openMusic(): Promise<MediaStream> {
  if (desktopPlatform() === "linux") return openLinuxSystemAudio();
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true, // required to ask for sound; stopped straight away
    audio: {
      systemAudio: "include",
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 2,
    } as MediaTrackConstraints,
  });
  stream.getVideoTracks().forEach((track) => track.stop());
  return stream;
}

async function connectSound(): Promise<void> {
  const mine = audio;
  if (!mine) return;
  let stream: MediaStream | null = null;
  try {
    stream = await openMusic();
  } catch (error) {
    console.error("[cast] no clean sound, using the visuals' capture:", error);
  }
  if (audio !== mine) {
    stream?.getTracks().forEach((track) => track.stop());
    return;
  }
  const tracks = (stream ?? analysed)?.getAudioTracks().filter((track) => track.readyState === "live") ?? [];
  mine.source?.disconnect();
  mine.stream?.getTracks().forEach((track) => track.stop());
  mine.stream = stream;
  mine.source = tracks.length ? mine.context.createMediaStreamSource(new MediaStream(tracks)) : null;
  mine.source?.connect(mine.input);
}

/** The visuals' capture started, stopped or moved to another output. */
export function setCastSound(stream: MediaStream | null): void {
  if (stream === analysed) return;
  analysed = stream;
  if (stream) void connectSound();
}

function soundTrack(): MediaStreamTrack {
  if (!audio) {
    const context = new AudioContext({ sampleRate: 48000 });
    const input = context.createDelay(1);
    input.delayTime.value = SOUND_DELAY;
    const output = context.createMediaStreamDestination();
    input.connect(output);
    const track = output.stream.getAudioTracks()[0];
    track.contentHint = "music";
    audio = { context, input, source: null, stream: null, track };
    void connectSound();
  }
  return audio.track;
}

function pictureStream(source: string): Promise<MediaStream> {
  if (picture?.source !== source) {
    void picture?.stream.then((old) => old.getTracks().forEach((track) => track.stop()), () => {});
    const size = { minWidth: WIDTH, maxWidth: WIDTH, minHeight: HEIGHT, maxHeight: HEIGHT, maxFrameRate: FPS };
    const constraints = { audio: false, video: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: source, ...size } } };
    picture = { source, stream: navigator.mediaDevices.getUserMedia(constraints as unknown as MediaStreamConstraints) };
  }
  return picture!.stream;
}

function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    window.setTimeout(resolve, 1500);
    pc.addEventListener("icegatheringstatechange", () => pc.iceGatheringState === "complete" && resolve());
  });
}

function end(id: string): void {
  sessions.get(id)?.close();
  if (!sessions.delete(id) || sessions.size) return;
  void picture?.stream.then((stream) => stream.getTracks().forEach((track) => track.stop()), () => {});
  picture = null;
  audio?.stream?.getTracks().forEach((track) => track.stop());
  audio?.context.close().catch(() => {});
  audio = null;
}

async function offer(id: string, source: string, sound: boolean): Promise<string> {
  const pc = new RTCPeerConnection();
  sessions.set(id, pc);
  const cast = getBridge()!.cast!;
  pc.addEventListener("connectionstatechange", () => {
    cast.state(id, pc.connectionState);
    if (pc.connectionState === "failed" || pc.connectionState === "closed") end(id);
  });
  // The TV remote's arrow keys come back this way.
  pc.createDataChannel("remote").onmessage = (event) => cast.key(String(event.data));

  const stream = await pictureStream(source);
  const [track] = stream.getVideoTracks();
  track.contentHint = "motion";
  const together = new MediaStream();
  const video = pc.addTransceiver(track, {
    direction: "sendonly",
    streams: [together],
    sendEncodings: [{ maxBitrate: MAX_KBPS * 1000, maxFramerate: FPS, priority: "high", networkPriority: "high" }],
  });
  // H.264: every TV decodes it in hardware.
  const codecs = RTCRtpSender.getCapabilities("video")?.codecs ?? [];
  const h264 = codecs.filter((codec) => /h264/i.test(codec.mimeType));
  if (h264.length) video.setCodecPreferences([...h264, ...codecs.filter((codec) => !/h264/i.test(codec.mimeType))]);
  const parameters = video.sender.getParameters();
  parameters.degradationPreference = "maintain-resolution";
  await video.sender.setParameters(parameters);
  pc.addTransceiver(sound ? soundTrack() : "audio", {
    direction: "sendonly",
    streams: [together],
    sendEncodings: [{ maxBitrate: SOUND_KBPS * 1000, priority: "high", networkPriority: "high" }],
  });
  await pc.setLocalDescription(await pc.createOffer());
  await gathered(pc);
  return pc.localDescription!.sdp;
}

// Opus as for a music service, not a call: stereo, constant quality, and no
// bits spent on speech-style loss protection.
const MUSIC = `minptime=10;stereo=1;sprop-stereo=1;maxaveragebitrate=${SOUND_KBPS * 1000};cbr=1;useinbandfec=0;usedtx=0`;

/** Start at a good bitrate rather than climbing to it, and send stereo music. */
function tuned(sdp: string): string {
  return sdp
    .replace(/a=fmtp:\d+ [^\r\n]*profile-level-id[^\r\n]*/g, (line) =>
      `${line};x-google-start-bitrate=${START_KBPS};x-google-min-bitrate=4000;x-google-max-bitrate=${MAX_KBPS}`)
    .replace(/a=fmtp:\d+ [^\r\n]*minptime[^\r\n]*/, (line) => `${line.split(" ")[0]} ${MUSIC}`);
}

export function startCast(): void {
  const cast = getBridge()?.cast;
  if (!cast) return;
  cast.onRequest(async (request) => {
    try {
      if (request.type === "offer") {
        cast.offer(request.id, await offer(request.id, request.source, request.sound));
      } else if (request.type === "answer") {
        await sessions.get(request.id)?.setRemoteDescription({ type: "answer", sdp: tuned(request.sdp) });
      } else if (request.type === "sound") {
        const track = request.on ? soundTrack() : null;
        for (const session of sessions.values()) {
          await session.getTransceivers()[1]?.sender.replaceTrack(track);
        }
      } else {
        end(request.id);
      }
    } catch (error) {
      console.error("[cast]", error);
      if (request.type === "offer") cast.offer(request.id, null);
      if (request.type !== "sound") end(request.id);
    }
  });
}

// For checking picture quality from the console.
(window as unknown as { __vizjamCast?: unknown }).__vizjamCast = async () => {
  const report: Record<string, unknown>[] = [];
  for (const pc of sessions.values()) {
    (await pc.getStats()).forEach((stat) => {
      if (stat.type !== "outbound-rtp" || stat.kind !== "video") return;
      report.push({
        fps: stat.framesPerSecond,
        size: `${stat.frameWidth}x${stat.frameHeight}`,
        encoder: stat.encoderImplementation,
        mbps: Math.round((stat.targetBitrate ?? 0) / 1e5) / 10,
        qp: Math.round(stat.qpSum / Math.max(1, stat.framesEncoded)),
        limit: stat.qualityLimitationReason,
      });
    });
  }
  return report;
};
