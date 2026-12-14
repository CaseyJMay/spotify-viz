const MEDIA_NOISE = /\b(?:official\s+)?(?:music\s*video|lyric\s+video|visuali[sz]er|video\s*clip)\b/giu;
const CONTROL_NOISE = /\b(?:pause|play|next|previous|shuffle|repeat|queue|volume|connect\s+to\s+a\s+device)\b/iu;
const TIME_TOKEN = /(?:^|\s)[\u2022\u00b7|+-]*\s*\d{1,2}:\d{2}(?=\s|$)/g;

export interface ValidMetadata {
  valid: boolean;
  title: string;
  artists: string;
  reason?: string;
  requiredSamples: number;
}

function normalize(value: string): string {
  return value
    .normalize("NFC")
    .replace(TIME_TOKEN, " ")
    .replace(MEDIA_NOISE, " ")
    .replace(/\s*[\u2022\u00b7|]+\s*/g, " \u00b7 ")
    .replace(/\s+/g, " ")
    .replace(/^[\s+\u00b7:;,.-]+|[\s+\u00b7:;,.-]+$/g, "")
    .trim();
}

function plausible(value: string, confidence: number, kind: "title" | "artist"): boolean {
  if (!value || value.length > (kind === "title" ? 110 : 170)) return false;
  if (CONTROL_NOISE.test(value)) return false;
  const letters = value.match(/\p{L}/gu)?.length ?? 0;
  if (letters === 0 || (value.length <= 2 && confidence < 88)) return false;
  if (/\p{L}/u.test(value) && /\d/.test(value) && !/\s/.test(value) && confidence < 82) return false;
  const useful = value.match(/[\p{L}\p{N}&'\u2019().,+\- \u00b7]/gu)?.length ?? 0;
  return useful / value.length >= 0.72;
}

export function validateMetadata(rawTitle: string, rawArtists: string, confidence: number): ValidMetadata {
  // A compact Spotify play icon is occasionally read as a list index before
  // article-led titles (for example "7 a thousand years"). Keep numeric song
  // titles intact and remove only this narrow, observed UI artifact.
  const title = normalize(rawTitle.replace(/^\s*\d\s+(?=(?:a|an|the)\s)/iu, ""));
  const artists = normalize(rawArtists.replace(/^\s*\d+\s*[).:]\s*/, ""));
  const requiredSamples = confidence >= 86 ? 2 : confidence >= 65 ? 3 : 4;
  if (confidence < 52) return { valid: false, title, artists, reason: "low-confidence", requiredSamples };
  if (!plausible(title, confidence, "title")) return { valid: false, title, artists, reason: "implausible-title", requiredSamples };
  if (!plausible(artists, confidence, "artist")) return { valid: false, title, artists, reason: "implausible-artist", requiredSamples };
  if (title.toLocaleLowerCase() === artists.toLocaleLowerCase()) {
    return { valid: false, title, artists, reason: "duplicate-fields", requiredSamples };
  }
  return { valid: true, title, artists, requiredSamples };
}
