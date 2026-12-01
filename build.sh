#!/usr/bin/env bash
#
# Build loadable packages for Chrome and Firefox.
#   ./build.sh
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$ROOT/src"
DIST="$ROOT/dist"

rm -rf "$DIST"
mkdir -p "$DIST/chrome" "$DIST/firefox"

cp -R "$SRC/." "$DIST/chrome/"
cp -R "$SRC/." "$DIST/firefox/"

# Chrome rejects the Firefox-only key, Firefox wants it. Same code otherwise.
node - "$DIST/chrome/manifest.json" "$DIST/firefox/manifest.json" <<'NODE'
const fs = require("fs");

const chromePath = process.argv[2];
const firefoxPath = process.argv[3];

// Change this to an id you control before publishing on AMO.
const GECKO_ID = "intra42-themes@local";

const chrome = JSON.parse(fs.readFileSync(chromePath, "utf8"));
delete chrome.browser_specific_settings;
fs.writeFileSync(chromePath, JSON.stringify(chrome, null, 2) + "\n");

const firefox = JSON.parse(fs.readFileSync(firefoxPath, "utf8"));
firefox.browser_specific_settings = firefox.browser_specific_settings || {};
firefox.browser_specific_settings.gecko =
  firefox.browser_specific_settings.gecko || {};
firefox.browser_specific_settings.gecko.id = GECKO_ID;
firefox.browser_specific_settings.gecko.strict_min_version = "109.0";
fs.writeFileSync(firefoxPath, JSON.stringify(firefox, null, 2) + "\n");
NODE

(cd "$DIST/chrome" && zip -qr ../intra42-themes-chrome.zip .)
(cd "$DIST/firefox" && zip -qr ../intra42-themes-firefox.zip .)

echo "Built:"
ls -lh "$DIST"/*.zip
