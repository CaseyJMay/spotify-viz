const STORAGE_KEY = "vizjam:diagnostics:v1";
const MAX_EVENTS = 600;
const MAX_CAPTURES = 10;
const MAX_CAPTURE_WIDTH = 960;

export interface DiagnosticEvent {
  at: string;
  type: string;
  details?: Record<string, unknown>;
}

interface DiagnosticCapture {
  at: string;
  kind: string;
  image: string;
  width: number;
  height: number;
  details?: Record<string, unknown>;
}

function readEvents(): DiagnosticEvent[] {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? (JSON.parse(stored) as DiagnosticEvent[]) : [];
  } catch {
    return [];
  }
}

let events = typeof window === "undefined" ? [] : readEvents();
// Images intentionally stay in memory: they are available for the current
// debugging session without filling localStorage or surviving a reload.
let captures: DiagnosticCapture[] = [];

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") {
    return value.length > 280 ? `${value.slice(0, 240)}… (${value.length} chars)` : value;
  }
  if (depth >= 4) return "[max depth]";
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitizeValue(item, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        sanitizeValue(item, depth + 1),
      ])
    );
  }
  return value;
}

export function recordDiagnostic(
  type: string,
  details?: Record<string, unknown>
): void {
  const event: DiagnosticEvent = {
    at: new Date().toISOString(),
    type,
    ...(details ? { details: sanitizeValue(details) as Record<string, unknown> } : {}),
  };
  events = [...events.slice(-(MAX_EVENTS - 1)), event];
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(events));
  } catch {
    // Diagnostics must never interfere with rendering if storage is blocked.
  }
}

export function recordDiagnosticCapture(
  kind: string,
  source: HTMLCanvasElement,
  details?: Record<string, unknown>
): void {
  try {
    const scale = Math.min(1, MAX_CAPTURE_WIDTH / source.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    captures = [
      ...captures.slice(-(MAX_CAPTURES - 1)),
      {
        at: new Date().toISOString(),
        kind,
        image: canvas.toDataURL("image/jpeg", 0.72),
        width: canvas.width,
        height: canvas.height,
        ...(details ? { details: sanitizeValue(details) as Record<string, unknown> } : {}),
      },
    ];
  } catch {
    // Debug capture must never interfere with metadata recognition.
  }
}

export function getDiagnosticReport(): string {
  const navigatorMemory = navigator as Navigator & {
    deviceMemory?: number;
  };
  return JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      location: window.location.href,
      userAgent: navigator.userAgent,
      hardwareConcurrency: navigator.hardwareConcurrency,
      deviceMemoryGb: navigatorMemory.deviceMemory,
      visibility: document.visibilityState,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        devicePixelRatio: window.devicePixelRatio,
      },
      events,
    },
    null,
    2
  );
}

export async function copyDiagnosticReport(): Promise<void> {
  const report = getDiagnosticReport();
  try {
    await navigator.clipboard.writeText(report);
    return;
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = report;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    textarea.remove();
    if (!copied) throw new Error("Clipboard access was denied.");
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

export function downloadDiagnosticCaptures(): number {
  if (captures.length === 0) return 0;
  const cards = captures.map((capture) => {
    const details = escapeHtml(JSON.stringify(capture.details ?? {}, null, 2));
    return `<article><h2>${escapeHtml(capture.kind)}</h2><p>${escapeHtml(capture.at)} - ${capture.width}x${capture.height}</p><img src="${capture.image}" alt="Saved OCR source frame"><pre>${details}</pre></article>`;
  }).join("\n");
  const report = escapeHtml(getDiagnosticReport());
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>VizJam OCR captures</title><style>body{margin:0;padding:24px;background:#101417;color:#eaf1f3;font:14px system-ui}main{max-width:1100px;margin:auto}article{margin:0 0 32px;padding:18px;background:#182126;border-radius:12px}img{display:block;width:100%;height:auto;margin:12px 0;background:#000}h2{margin:0 0 4px}p{color:#9fb0b8}pre{white-space:pre-wrap;overflow-wrap:anywhere;color:#c7d5da}details{margin-top:40px}</style></head><body><main><h1>VizJam OCR capture bench</h1><p>${captures.length} most recent OCR attempts from this session. Each image contains the shared frame above and the exact thresholded OCR crop below.</p>${cards}<details><summary>Diagnostic event log</summary><pre>${report}</pre></details></main></body></html>`;
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `vizjam-ocr-captures-${new Date().toISOString().replace(/[:.]/g, "-")}.html`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return captures.length;
}

if (typeof window !== "undefined") {
  (
    window as typeof window & {
      __VIZJAM_DIAGNOSTICS__?: () => string;
      __VIZJAM_CAPTURE_BENCH__?: () => number;
    }
  ).__VIZJAM_DIAGNOSTICS__ = getDiagnosticReport;
  (
    window as typeof window & {
      __VIZJAM_CAPTURE_BENCH__?: () => number;
    }
  ).__VIZJAM_CAPTURE_BENCH__ = downloadDiagnosticCaptures;
}
