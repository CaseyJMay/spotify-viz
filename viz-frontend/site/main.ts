// vizjam.app: the download page. Finds the latest release on GitHub, points
// every download link at its file, and offers the right one for this computer.
// Without the GitHub API (offline, rate-limited), every link still goes to the
// latest release's page, which lists all the files.
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource-variable/geist/wght.css";
import "./site.css";

const REPO = "CaseyJMay/spotify-viz";
const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;

type AssetKey =
  | "mac-arm64"
  | "mac-x64"
  | "win-x64"
  | "win-arm64"
  | "deb-x64"
  | "deb-arm64"
  | "appimage-x64"
  | "appimage-arm64"
  | "carthing";

interface Asset {
  name: string;
  size: number;
  browser_download_url: string;
}
interface Release {
  tag_name: string;
  published_at: string;
  html_url: string;
  assets: Asset[];
}

// Which file is which, by name: VizJam-<version>-<arch>.<ext>.
const MATCHERS: Record<AssetKey, (name: string) => boolean> = {
  "mac-arm64": (n) => n.endsWith(".dmg") && n.includes("arm64"),
  "mac-x64": (n) => n.endsWith(".dmg") && !n.includes("arm64"),
  "win-x64": (n) => n.endsWith(".exe") && n.includes("x64"),
  "win-arm64": (n) => n.endsWith(".exe") && n.includes("arm64"),
  "deb-x64": (n) => n.endsWith(".deb") && n.includes("amd64"),
  "deb-arm64": (n) => n.endsWith(".deb") && n.includes("arm64"),
  "appimage-x64": (n) => n.endsWith(".AppImage") && n.includes("x86_64"),
  "appimage-arm64": (n) => n.endsWith(".AppImage") && n.includes("arm64"),
  carthing: (n) => n.startsWith("VizJam-CarThing-") && n.endsWith(".zip"),
};

type Os = "mac" | "windows" | "linux" | "mobile" | "other";
interface Visitor {
  os: Os;
  /** "arm" or "x86" when the browser says; null when it can't (Safari). */
  arch: "arm" | "x86" | null;
}

interface UAData {
  platform?: string;
  mobile?: boolean;
  getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string }>;
}

async function detectVisitor(): Promise<Visitor> {
  const ua = navigator.userAgent;
  const data = (navigator as Navigator & { userAgentData?: UAData }).userAgentData;
  const platform = (data?.platform || "").toLowerCase();
  let os: Os = "other";
  if (data?.mobile || /iPhone|iPad|iPod|Android/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) {
    os = "mobile";
  } else if (platform === "macos" || /Macintosh|Mac OS X/.test(ua)) os = "mac";
  else if (platform === "windows" || /Windows/.test(ua)) os = "windows";
  else if (platform === "linux" || platform === "chrome os" || /Linux|X11|CrOS/.test(ua)) os = "linux";

  let arch: Visitor["arch"] = null;
  try {
    const hints = await data?.getHighEntropyValues?.(["architecture"]);
    if (hints?.architecture === "arm") arch = "arm";
    else if (hints?.architecture === "x86") arch = "x86";
  } catch {
    /* not offered */
  }
  if (!arch && /aarch64|arm64/i.test(ua)) arch = "arm";
  return { os, arch };
}

/** The file to offer first, and how to describe it. */
function pick(visitor: Visitor): { key: AssetKey; label: string; detail: string } | null {
  switch (visitor.os) {
    case "mac":
      // Every Mac browser says "Intel" in its user agent, so only Chromium's
      // hints can tell; most Macs in use are Apple silicon now.
      return visitor.arch === "x86"
        ? { key: "mac-x64", label: "Download for Mac", detail: "Intel" }
        : { key: "mac-arm64", label: "Download for Mac", detail: "Apple silicon" };
    case "windows":
      return visitor.arch === "arm"
        ? { key: "win-arm64", label: "Download for Windows", detail: "ARM" }
        : { key: "win-x64", label: "Download for Windows", detail: "64-bit" };
    case "linux":
      return visitor.arch === "arm"
        ? { key: "deb-arm64", label: "Download for Linux", detail: ".deb · arm64" }
        : { key: "deb-x64", label: "Download for Linux", detail: ".deb · amd64" };
    default:
      return null;
  }
}

const ICONS: Record<string, string> = {
  mac: '<svg viewBox="0 0 24 24"><path d="M16.4 12.6c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.8.9-3.5.9-.7 0-1.8-.8-3-.8-1.5 0-3 .9-3.8 2.3-1.6 2.8-.4 7 1.2 9.3.8 1.1 1.7 2.4 2.9 2.3 1.2 0 1.6-.7 3-.7s1.8.7 3 .7c1.3 0 2.1-1.1 2.8-2.3.9-1.3 1.3-2.6 1.3-2.6s-2.5-1-2.5-3.8zM14.2 5.8c.6-.8 1.1-1.9 1-3-1 0-2.1.6-2.8 1.4-.6.7-1.2 1.8-1 2.9 1 .1 2.1-.5 2.8-1.3z"/></svg>',
  windows: '<svg viewBox="0 0 24 24"><path d="M3 5.4l7.4-1v7.1H3zM11.3 4.3L21 3v8.5h-9.7zM3 12.4h7.4v7.2L3 18.6zM11.3 12.4H21V21l-9.7-1.3z"/></svg>',
  linux: '<svg viewBox="0 0 24 24"><path d="M12 2.5c-2.2 0-3.6 1.9-3.6 4.6 0 1.4.4 2.3.1 3.2-.5 1.3-2.6 3.3-3 5.6-.3 1.5.4 2.2 1.1 2.5-.3.9.1 2.3 1.9 2.3 1.2 0 1.9-.6 3.5-.6s2.3.6 3.5.6c1.8 0 2.2-1.4 1.9-2.3.7-.3 1.4-1 1.1-2.5-.4-2.3-2.5-4.3-3-5.6-.3-.9.1-1.8.1-3.2 0-2.7-1.4-4.6-3.6-4.6z"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19.5h14"/></svg>',
};

const megabytes = (bytes: number) =>
  bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${Math.round(bytes / 1048576)} MB`;
const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector);
const $$ = <T extends Element>(selector: string) => Array.from(document.querySelectorAll<T>(selector));

async function latestRelease(): Promise<Release | null> {
  try {
    const response = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!response.ok) return null;
    return (await response.json()) as Release;
  } catch {
    return null;
  }
}

function showRelease(release: Release): Partial<Record<AssetKey, Asset>> {
  const found: Partial<Record<AssetKey, Asset>> = {};
  for (const [key, matches] of Object.entries(MATCHERS) as [AssetKey, (n: string) => boolean][]) {
    const asset = release.assets.find((a) => matches(a.name));
    if (asset) found[key] = asset;
  }
  for (const link of $$<HTMLAnchorElement>("[data-asset]")) {
    const asset = found[link.dataset.asset as AssetKey];
    if (asset) {
      link.href = asset.browser_download_url;
      link.setAttribute("download", "");
      const size = document.createElement("span");
      size.className = "file__size";
      size.textContent = ` · ${megabytes(asset.size)}`;
      link.querySelector("small")!.append(size);
    } else {
      // Not in this release (e.g. Windows before its first release): say so.
      link.classList.add("file--missing");
      link.href = release.html_url;
      link.querySelector("small")!.textContent = "Coming in the next release";
    }
  }
  for (const link of $$<HTMLAnchorElement>("[data-releases]")) link.href = release.html_url;
  const version = release.tag_name.replace(/^v/, "");
  const date = new Date(release.published_at).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
  $("[data-meta]")!.textContent = `Version ${version} · released ${date} · free`;
  return found;
}

async function main() {
  const [visitor, release] = await Promise.all([detectVisitor(), latestRelease()]);
  const found = release ? showRelease(release) : {};
  const choice = pick(visitor);

  const primary = $<HTMLAnchorElement>("[data-primary]")!;
  const icon = $("[data-primary-icon]")!;
  const label = $("[data-primary-label]")!;
  const detail = $("[data-primary-detail]")!;
  const note = $<HTMLParagraphElement>("[data-note]")!;

  if (choice) {
    const asset = found[choice.key];
    icon.innerHTML = ICONS[visitor.os] ?? ICONS.download;
    label.textContent = choice.label;
    if (asset) {
      primary.href = asset.browser_download_url;
      primary.setAttribute("download", "");
      detail.textContent = `${choice.detail} · ${megabytes(asset.size)}`;
    } else {
      primary.href = release ? release.html_url : RELEASES_PAGE;
      detail.textContent = release ? `${choice.detail} · see the release for this one` : choice.detail;
    }
    if (visitor.os === "mac" && visitor.arch !== "x86") {
      const intel = found["mac-x64"];
      note.innerHTML = `On an Intel Mac? <a href="${intel?.browser_download_url ?? RELEASES_PAGE}">Download the Intel version</a>.`;
      note.hidden = false;
    }
  } else {
    icon.innerHTML = ICONS.download;
    label.textContent = "Download VizJam";
    detail.textContent = "For Mac, Windows and Linux";
    if (visitor.os === "mobile") {
      note.textContent = "VizJam is a desktop app: open this page on your Mac, PC or Linux computer.";
      note.hidden = false;
    }
  }
  document.body.classList.add("is-ready");

  // After a download starts, point to the install steps for that platform.
  primary.addEventListener("click", () => {
    if (!choice || !primary.hasAttribute("download")) return;
    const help = document.querySelector<HTMLDetailsElement>(`[data-platform="${visitor.os}"] details`);
    if (help) {
      help.open = true;
      setTimeout(() => help.scrollIntoView({ behavior: "smooth", block: "center" }), 400);
    }
  });
}

// The clips play only while on screen, and not at all for people who ask for
// less motion (they keep the still frame).
function playClips() {
  const videos = $$<HTMLVideoElement>("video");
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    for (const v of videos) {
      v.removeAttribute("autoplay");
      v.pause();
    }
    return;
  }
  const seen = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const v = target as HTMLVideoElement;
        if (isIntersecting) void v.play().catch(() => {});
        else v.pause();
      }
    },
    { rootMargin: "120px" },
  );
  for (const v of videos) seen.observe(v);
}

main();
playClips();
