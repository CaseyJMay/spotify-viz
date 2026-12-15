// electron-builder afterSign hook: signs VizJam.app with the "VizJam
// Self-Signed" certificate until there is an Apple Developer ID.
//
// Why: macOS remembers privacy permissions (Screen Recording, Automation) by
// the app's signature. An ad-hoc signature changes with every build, so users
// would have to re-enable Screen Recording after each update. A stable
// certificate keeps those permissions across updates. (Gatekeeper still warns
// on first open: only a Developer ID + notarization removes that.)
//
// Where the certificate comes from, in order:
//   1. VIZJAM_SIGN_P12_BASE64 + VIZJAM_SIGN_PASSWORD (GitHub Actions secrets)
//   2. desktop/signing/vizjam-self-signed.p12 + desktop/signing/password.txt
// With neither, the app is ad-hoc signed and a warning is printed.
const { execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SIGNING_DIR = path.join(__dirname, "..", "signing");

function loadIdentity() {
  if (process.env.VIZJAM_SIGN_P12_BASE64) {
    return {
      p12: Buffer.from(process.env.VIZJAM_SIGN_P12_BASE64, "base64"),
      password: process.env.VIZJAM_SIGN_PASSWORD || "",
    };
  }
  const p12Path = path.join(SIGNING_DIR, "vizjam-self-signed.p12");
  const passwordPath = path.join(SIGNING_DIR, "password.txt");
  if (fs.existsSync(p12Path) && fs.existsSync(passwordPath)) {
    return { p12: fs.readFileSync(p12Path), password: fs.readFileSync(passwordPath, "utf8").trim() };
  }
  return null;
}

const run = (cmd, args) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"] }).toString();

function sign(appPath, identity, keychain) {
  const args = ["--force", "--deep", "--timestamp=none", "--sign", identity];
  if (keychain) args.push("--keychain", keychain);
  run("codesign", [...args, appPath]);
  run("codesign", ["--verify", "--deep", "--strict", appPath]);
}

exports.default = async function signMac(context) {
  if (context.electronPlatformName !== "darwin") return;
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const identity = loadIdentity();

  if (!identity) {
    console.warn(
      "  • VizJam signing certificate not found: ad-hoc signing. Users will have to " +
        "re-enable Screen Recording after updating to this build."
    );
    sign(appPath, "-");
    return;
  }

  // A throwaway keychain keeps the certificate out of the login keychain.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vizjam-sign-"));
  const keychain = path.join(tmp, "signing.keychain-db");
  const p12File = path.join(tmp, "identity.p12");
  const keychainPassword = crypto.randomBytes(18).toString("hex");
  // codesign only finds identities in the user's keychain search list, so the
  // throwaway keychain joins it while signing; the list is restored afterwards.
  const originalSearchList = run("security", ["list-keychains", "-d", "user"])
    .split("\n")
    .map((line) => line.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);
  try {
    fs.writeFileSync(p12File, identity.p12, { mode: 0o600 });
    run("security", ["create-keychain", "-p", keychainPassword, keychain]);
    run("security", ["set-keychain-settings", keychain]); // no auto-lock
    run("security", ["unlock-keychain", "-p", keychainPassword, keychain]);
    run("security", [
      "import", p12File, "-k", keychain, "-f", "pkcs12",
      "-P", identity.password, "-T", "/usr/bin/codesign",
    ]);
    run("security", [
      "set-key-partition-list", "-S", "apple-tool:,apple:", "-s", "-k", keychainPassword, keychain,
    ]);
    run("security", ["list-keychains", "-d", "user", "-s", keychain, ...originalSearchList]);
    // Sign by certificate hash: the certificate isn't trusted by the system, so
    // a lookup by name would skip it.
    const listing = run("security", ["find-identity", "-p", "codesigning", keychain]);
    const match = /\b([0-9A-F]{40})\b\s+"VizJam Self-Signed"/.exec(listing);
    if (!match) throw new Error(`"VizJam Self-Signed" not found in the signing keychain:\n${listing}`);
    sign(appPath, match[1], keychain);
    console.log(`  • signed ${path.basename(appPath)} with "VizJam Self-Signed"`);
  } finally {
    try {
      run("security", ["list-keychains", "-d", "user", "-s", ...originalSearchList]);
    } catch (err) {
      console.warn(`  • could not restore the keychain search list: ${err.message}`);
    }
    try {
      run("security", ["delete-keychain", keychain]);
    } catch {
      /* already gone */
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
};
