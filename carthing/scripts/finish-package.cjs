#!/usr/bin/env node
// After `deskthing package`: mark the server bundle as an ES module (DeskThing loads it with
// import) and write the release zip as VizJam-CarThing-<version>.zip.
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const root = path.join(__dirname, "..");
const dist = path.join(root, "dist");
const { version } = require(path.join(root, "package.json"));

fs.writeFileSync(path.join(dist, "server", "package.json"), JSON.stringify({ type: "module" }, null, 2) + "\n");

const zip = path.join(dist, `VizJam-CarThing-${version}.zip`);
fs.rmSync(zip, { force: true });
for (const f of fs.readdirSync(dist)) if (/^vizjam-carthing-v.*\.zip$/.test(f)) fs.rmSync(path.join(dist, f));
execFileSync("zip", ["-qr", zip, "manifest.json", "client", "server", "icons"], { cwd: dist, stdio: "inherit" });
console.log(`Packaged ${path.relative(root, zip)}`);
