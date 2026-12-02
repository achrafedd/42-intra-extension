#!/usr/bin/env bash
#
# Lightweight sanity checks (no dependencies beyond node + python3).
#   ./scripts/check.sh
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "→ JavaScript syntax"
for file in src/*.js; do
  node --check "$file"
  echo "  ok $file"
done

echo "→ Manifest references"
python3 - <<'PY'
import json
import pathlib
import sys

src = pathlib.Path("src")
manifest = json.loads((src / "manifest.json").read_text())

missing = []

def need(path):
    if not (src / path).exists():
        missing.append(path)

for path in manifest.get("icons", {}).values():
    need(path)
for path in manifest.get("action", {}).get("default_icon", {}).values():
    need(path)
need(manifest["action"]["default_popup"])
for script in manifest["content_scripts"]:
    for path in script.get("js", []) + script.get("css", []):
        need(path)

if missing:
    print("  missing:", ", ".join(sorted(set(missing))))
    sys.exit(1)
print("  ok")
PY

echo "→ Theme catalog"
node - <<'NODE'
require("./src/themes.js");
const themes = globalThis.I42.themes;
const ids = new Set();
const hex = /^#[0-9a-f]{6}$/i;

for (const theme of themes) {
  if (ids.has(theme.id)) throw new Error("duplicate theme id: " + theme.id);
  ids.add(theme.id);
  if (!theme.name) throw new Error(theme.id + ": missing name");
  for (const [key, value] of Object.entries(theme.palette)) {
    if (!hex.test(value)) throw new Error(theme.id + "." + key + " is not hex: " + value);
  }
}

console.log("  ok (" + themes.length + " themes: " + [...ids].join(", ") + ")");

const { contrastText, luminance } = globalThis.I42.color;
for (let channel = 0; channel <= 255; channel++) {
  const background = "#" + channel.toString(16).padStart(2, "0").repeat(3);
  const pair = [luminance(background), luminance(contrastText(background))];
  const ratio = (Math.max(...pair) + 0.05) / (Math.min(...pair) + 0.05);
  if (ratio < 4.5) throw new Error(background + ": accent text contrast below 4.5:1");
}
console.log("  ok (accent text contrast across the luminance range)");
NODE

echo "→ Layout and hover overrides"
python3 - <<'PY'
import pathlib
import sys

css = pathlib.Path("src/base.css").read_text()
js = pathlib.Path("src/content.js").read_text()
html = pathlib.Path("src/popup.html").read_text()

required = {
    "hover utility override": '[class*="hover:bg-zinc"]',
    "project hover override": '[class*="project-card"]',
    "square edges": 'data-i42-edges="square"',
    "level cards": 'data-i42-projects="levels"',
    "quest class": '.i42-quest',
    "accept button": '.i42-accept',
    "legacy accept button": '.i42-register',
    "details link": '.i42-details',
    "accept link": '.i42-accept-link',
    "quest title": '.i42-quest-title',
    "xp custom property": '--i42-quest-xp',
    "info custom property": '--i42-quest-info',
    "recommended card": '.i42-rec-card',
    "recommended frame": '.i42-rec-frame',
    "recommended body": '.i42-rec-body',
    "recommended description": '.i42-rec-desc',
    "recommended accept button": '.i42-rec-btn-accept',
    "recommended subject button": '.i42-rec-btn-subject',
}
missing = [label for label, token in required.items() if token not in css]

forbidden_css = (
    'content: "LVL"',
    'i42-card-front',
    '.i42-xp',
    '.i42-info-chip',
    'data-i42-quest',
    'data-i42-sidebar-source',
    'data-i42-sidebar="bottom"',
    'i42-bottom-dock',
)
for token in forbidden_css:
    if token in css:
        missing.append("base.css must not contain " + token)

forbidden_js = (
    'state.projects',
    'state.sidebar',
    'LAYOUT_SIDEBARS',
    'syncBottomDock',
    'sidebarLinks',
    'CARD_ANCESTOR_SELECTOR',
    'i42-card-front',
    'data-i42-quest',
    'data-i42-sidebar-source',
    'front.appendChild',
)
for token in forbidden_js:
    if token in js:
        missing.append("content.js must not contain " + token)

for token in (
    'data-i42-edges',
    'data-i42-sidebar',
    'data-i42-projects',
    'data-i42-fixture-projects',
    'isProjectsListPage',
    'isHomeDashboard',
    'hasProjectListHint',
    'PROJECT_LIST_HINT_SELECTOR',
    'PROJECT_LINK_SELECTOR',
    'queryAllDeep',
    'closestMatchOrSelf',
    'singleProjectHost',
    'inNavigation',
    'i42debug',
    'removeBottomDock',
    'i42-quest',
    'i42-accept',
    'i42-accept-link',
    'i42-details',
    'i42-quest-title',
    'i42-injected',
    'collectCards()',
    '--i42-quest-xp',
    '--i42-quest-info',
    'cardObserver.disconnect()',
    'isRecommendedProjectCard',
    'fetchProjectMeta',
    'i42-rec-card',
):
    if token not in js:
        missing.append("content.js: " + token)
for element_id in ('edges', 'layout-reset'):
    if 'id="' + element_id + '"' not in html:
        missing.append("popup.html: #" + element_id)
for stale_id in ('sidebar', 'projects'):
    if 'id="' + stale_id + '"' in html:
        missing.append("popup.html still has a " + stale_id + " toggle")
popup_js = pathlib.Path("src/popup.js").read_text()
for token in ('sidebarEl', 'state.sidebar', 'LAYOUT_SIDEBARS'):
    if token in popup_js:
        missing.append("popup.js still references " + token)
if missing:
    print("  missing:", ", ".join(missing))
    sys.exit(1)
print("  ok")
PY

echo "→ HTML script/style references"
python3 - <<'PY'
import pathlib
import re

src = pathlib.Path("src")
html = (src / "popup.html").read_text()
missing = [
    ref for ref in re.findall(r'(?:src|href)="([^"]+)"', html)
    if not ref.startswith(("http:", "https:", "#")) and not (src / ref).exists()
]
if missing:
    raise SystemExit("missing: " + ", ".join(missing))
print("  ok")
PY

echo "All checks passed."
