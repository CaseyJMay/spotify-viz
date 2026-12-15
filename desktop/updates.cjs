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
  // Prefer the DMG that matches this Mac's chip; fall back to the release page.
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const assets = release.assets || [];
  const dmg =
    assets.find((a) => a.name.endsWith(".dmg") && a.name.includes(arch)) ||
    assets.find((a) => a.name.endsWith(".dmg"));
  return {
    version: String(release.tag_name).replace(/^v/, ""),
    url: dmg ? dmg.browser_download_url : release.html_url || RELEASES_PAGE,
    notesUrl: release.html_url || RELEASES_PAGE,
  };
}

module.exports = { checkForUpdate, isNewer, RELEASES_PAGE };
