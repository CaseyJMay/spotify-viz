// Checks GitHub Releases for a newer VizJam.
//
// Builds aren't signed with an Apple Developer ID yet, and macOS won't let an
// unsigned app replace itself, so this points people to the new download
// rather than installing it. Once builds are signed, electron-updater can take
// over and install updates silently.
const { app, net } = require("electron");
const pkg = require("./package.json");

const { owner, repo } = pkg.vizjam.releases;
const LATEST_URL = `https://api.github.com/repos/${owner}/${repo}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${owner}/${repo}/releases/latest`;

// "v1.2.3" / "1.2.3-beta.1" -> [1, 2, 3]; pre-release tags never count as newer.
function parse(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(-.+)?$/.exec(String(version).trim());
  if (!match) return null;
  return { parts: match.slice(1, 4).map(Number), pre: Boolean(match[4]) };
}

function isNewer(candidate, current) {
  const a = parse(candidate);
  const b = parse(current);
  if (!a || !b || a.pre) return false;
  for (let i = 0; i < 3; i++) {
    if (a.parts[i] !== b.parts[i]) return a.parts[i] > b.parts[i];
  }
  return false;
}

/** Resolves to { version, url } when a newer release exists, else null. */
async function checkForUpdate() {
  const response = await net.fetch(LATEST_URL, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "VizJam-Desktop" },
  });
  if (response.status === 404) return null; // no releases published yet
  if (!response.ok) throw new Error(`GitHub responded ${response.status}`);
  const release = await response.json();
  if (release.draft || release.prerelease || !isNewer(release.tag_name, app.getVersion())) {
    return null;
  }
  // Prefer the download that matches this computer; fall back to the release page.
  const asset = pickAsset(release.assets || []);
  return {
    version: String(release.tag_name).replace(/^v/, ""),
    url: asset ? asset.browser_download_url : release.html_url || RELEASES_PAGE,
    notesUrl: release.html_url || RELEASES_PAGE,
  };
}

// Mac: the DMG for this chip. Windows: the installer for this chip. Linux:
// the same format this copy was installed from (AppImage or .deb), for this
// architecture.
function linuxFormat() {
  if (process.env.APPIMAGE) return ".AppImage";
  if (process.execPath.startsWith("/opt/")) return ".deb";
  return ".AppImage";
}
function pickAsset(assets, platform = process.platform, arch = process.arch) {
  const ext = platform === "linux" ? linuxFormat() : platform === "win32" ? ".exe" : ".dmg";
  const archNames = arch === "arm64" ? ["arm64", "aarch64"] : ["x64", "x86_64", "amd64"];
  const ofType = assets.filter((a) => a.name.endsWith(ext));
  return ofType.find((a) => archNames.some((n) => a.name.includes(n))) || (platform === "linux" ? null : ofType[0]) || null;
}

/** One line on how to install a downloaded update. */
function installHint(platform = process.platform) {
  if (platform === "win32") return "Download the new installer and run it: it replaces this version.";
  if (platform !== "linux") return "Download the new version, then drag it into Applications to replace this one.";
  return linuxFormat() === ".deb"
    ? "Download the new package and open it to install the update."
    : "Download the new AppImage and use it in place of this one.";
}

module.exports = { checkForUpdate, isNewer, pickAsset, installHint, RELEASES_PAGE };
