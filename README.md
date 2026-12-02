# Intra 42 Themes

A small, dependency-free browser extension for the 42 intranet
(`intra.42.fr`) with **15 hand-tuned themes** and optional **layout modes** —
including a minimal, game-inspired Arcade look.

![Extension popup](docs/popup.png)

## Features

- **15 preset themes** with live color previews in the popup:
  Midnight, AMOLED, Dracula, Nord, Catppuccin, Gruvbox, Tokyo Night, Rosé Pine,
  Solarized, Arcade, Cyberpunk, Matrix, Vaporwave, Retro Amber and Paper.
- **Layout controls**
  - **Edges:** Round or Square (square adds sharper borders and subtle CRT
    scanlines on the arcade-like presets).
  - **Navigation:** the normal left sidebar stays visible. There is no Sidebar
    dropdown, and no dock is injected.
- **My Projects gets game cards.** On the projects list only, each project
  becomes a framed card with name, XP (when the page exposes it), duration /
  difficulty / group, a registration action and a **Quest details ›** link to
  the subject. No `LVL` badge.
  - The native Intranet star/favourite badges are hidden inside quest cards.
  - When a row has no native register control, a **Register** link is
    appended to the project page, so every card has an action.
  - The original meta line is hidden, so XP/date/difficulty are not repeated
    twice on the same card.
  - V3 dashboard rows that only show a score do not contain XP; the badge is
    only drawn from a real `XP` / `points` value (never invented).
- Project/subject detail pages and other pages keep their normal layout.
- **Project Finder.** Open **Find projects** on My Projects or press
  **Alt+Shift+P** to search the projects on the page by name. Use **Save**
  and **Saved only** to keep a shortlist in this browser profile.
- **Calendars.** Logtime shows daily totals when the calendar exposes session
  durations. On event calendars, expand **Upcoming events in this view** and
  select an event to open its original calendar entry.
- **Consistent dark hover states.** Tailwind `hover:bg-*` utilities (used heavily
  by project cards) are overridden, so cards no longer flash white/grey.
- **Flash-free first paint**: the active theme is cached in `localStorage` and
  applied at `document_start`, before the page renders.
- **Accent override**: keep a preset but swap its accent color, or paste any
  hex color with the native picker.
- **Cross-device settings** via `chrome.storage.sync` (falls back gracefully
  when sync is unavailable).
- **Works in Chrome, Edge, Brave and Firefox** from one Manifest V3 codebase.
- **Covers Intra V3 and the legacy pages**: sets the shadcn/Intra CSS tokens
  (`--background`, `--card`, `--primary`, …), overrides Tailwind utilities and
  maps the old Bootstrap variables used by `profile.intra.42.fr`.
- **Styles the Keycloak login page** served from `intra.42.fr/auth`.
- **No tracking, no network requests.** Only your four preferences are stored.

| Theme | Mode | Accent |
| --- | --- | --- |
| Midnight | dark | `#00babc` |
| AMOLED | dark | `#00babc` |
| Dracula | dark | `#bd93f9` |
| Nord | dark | `#88c0d0` |
| Catppuccin | dark | `#cba6f7` |
| Gruvbox | dark | `#fabd2f` |
| Tokyo Night | dark | `#7aa2f7` |
| Rosé Pine | dark | `#c4a7e7` |
| Solarized | dark | `#268bd2` |
| Arcade | dark | `#ff2e88` |
| Cyberpunk | dark | `#00e5ff` |
| Matrix | dark | `#39ff14` |
| Vaporwave | dark | `#ff71ce` |
| Retro Amber | dark | `#ffb000` |
| Paper | light | `#0a7ea4` |

![Midnight preview](docs/preview-midnight.png)

![Arcade with square edges, a bottom dock and quest cards](docs/preview-arcade.png)

## Install

### Chrome / Edge / Brave (unpacked)

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `src/` folder of this repository.
   Alternatively, run `./build.sh`, unzip `dist/intra42-themes-chrome.zip`
   and select the unzipped folder.
4. Pin **Intra 42 Themes** to the toolbar.

Chrome shows a one-time "read and change your data on intra.42.fr" prompt —
that is the content script that applies the CSS.

### Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and select `src/manifest.json`.
3. The extension stays until Firefox is closed. Temporary add-ons are the
   quickest way to try it.

For a permanent install, the package must be signed: run `./build.sh` and
submit `dist/intra42-themes-firefox.zip` on
[addons.mozilla.org](https://addons.mozilla.org/developers/) (or use Firefox
Developer Edition / Nightly with `xpinstall.signatures.required` disabled).
Before publishing, change the placeholder id in the `GECKO_ID` variable at the
top of `build.sh` (`intra42-themes@local`) to an id you control, for example
`intra42themes@yourdomain.tld`.

## Usage

1. Open <https://intra.42.fr> and reload the tab once after installing.
2. Click the toolbar icon.
3. Pick a theme. The switch in the header turns theming on and off.
4. Optional: choose an accent swatch (or the `+` picker) to override the
   preset's accent. **Auto** restores the preset accent.
5. Under **Layout**, try `Square` edges; **Reset** restores round edges. The
   left sidebar is unchanged. Open **My Projects** to see the game cards.

The login page and all `*.intra.42.fr` subdomains are themed too.

## Layout modes

The layout options only add data attributes to `<html>`; the CSS is scoped to
`html[data-i42-theme]`, so everything is inert when the extension is off.

| Attribute | Values | Effect |
| --- | --- | --- |
| `data-i42-edges` | `square` | Removes rounded corners, sharpens borders, adds CRT scanlines on Arcade/Cyberpunk/Matrix/Retro Amber. |
| `data-i42-sidebar` | never set | The original left sidebar is left visible; no dock is injected. |
| `data-i42-projects` | `levels` on the projects list only | Framed game cards with XP/info/actions. No toggle and no `LVL` badge. |

Level styling targets common project containers (`project-list`,
`project-grid`, `project-card`, `project-tile`, `project-item`) and the `.i42-quest`
cards added by the enhancer. If Intra changes its markup, add the new class to
the selector lists in `src/base.css`.

Known project routes are enhanced (`projects.intra.42.fr` list pages,
`intra.42.fr/projects`, and `/projects` or `/users/<login>/projects` on profile
hosts). On the profile hosts, quest cards appear only on those project routes.
Other hosts may use project-list containers or at least two project links
outside navigation to detect a list. The home dashboard (`/`) is excluded.
A Recommended card shown inside a project list is included.
On those pages `content.js` turns each project into a game card. Project rows
are matched individually; when a page wrapper and its rows both match, the
deepest row wins, so the whole page never becomes one giant card. Navigation
and sidebar items (including “In Progress”) are excluded. It never
re-parents a node: the existing register control (`Register`, `Inscription`,
`Join`, `Enroll`, `Accept`) keeps its DOM position and handlers and is restyled
as **Register**. When a row has no register control (for example a V3-style
project link), a **Register** link to the project page
is appended. XP/`points` is read into a CSS custom property and drawn as a
badge; duration, difficulty, group/solo, rank, score and relative date become
an info line. The original metadata line is hidden once it has been copied into
the card chrome, and Intranet star badges are hidden inside the card. An
existing subject/details link becomes **Quest details ›**. If the card exposes
a real project/subject URL (link or `data-subject`/`data-href`/`data-url`) but
has no details link, a real anchor is appended — even on React pages, where it
is only added, never moved or removed. If a card is still missed, add its
container to `CARD_SELECTOR` or `PROJECT_HOST_SELECTOR` in `src/content.js`.

The left sidebar is never hidden. `content.js` only removes a dock left behind
by an older build; it does not create one.

## Preview without an account

The `demo/` folder contains a local mock of the Intra V3 interface. Open
`demo/demo.html` in any browser — no build step and no login required.

```
demo/demo.html?theme=arcade
demo/demo.html?theme=cyberpunk&edges=square
demo/demo.html?theme=arcade&edges=square
```

The theme chips and edge switch at the top work live; the left sidebar stays
visible and the project section demonstrates the game cards. This page is only a
preview; it is not part of the extension bundle.

## How it works

Intra V3 is a Tailwind + shadcn/ui app. Its colors come from HSL-triplet CSS
variables (`--background`, `--foreground`, `--card`, `--primary`, …) that are
usually scoped to `:root`, and many components still use hardcoded Tailwind
utilities such as `bg-white`, `hover:bg-zinc-100` or `text-black`.

The extension:

1. Runs `content.js` at `document_start`.
2. Reads a synchronous cache from `localStorage` and immediately sets
   `data-i42-theme`, `data-i42-mode`, the layout attributes and the `dark`
   class on `<html>`. This is what prevents the white flash.
3. Writes the active variables onto `<html>` with CSSOM
   (`style.setProperty`). This works even under a strict Content Security
   Policy, which can block injected `<style>` elements. The selection is then
   reconciled with `chrome.storage.sync`.
4. `base.css` (declared in the manifest) maps those variables onto Intra's
   shadcn tokens, Tailwind utilities (including `hover:` variants) and legacy
   Bootstrap components, then applies the optional layout modes.
5. On project lists/cards only, a small enhancer adds classes/CSS custom
   properties to existing cards and appends a details anchor when a real URL is
   available. It never moves or removes Intra's own nodes, and it leaves the
   sidebar alone.

Because the theme is just attributes on `<html>`, SPA navigation does not
reset it. A small `MutationObserver` re-applies them if the app strips them.

### Project layout

```
intra42-themes/
├── src/                  # the unpacked extension
│   ├── manifest.json
│   ├── themes.js         # theme catalog + color math + CSS variable builder
│   ├── content.js        # applies theme + layout at document_start
│   ├── base.css          # all Intranet and layout overrides
│   ├── popup.html/css/js # toolbar UI
│   └── icons/
├── demo/demo.html        # offline Intra V3 mock to preview themes/layouts
├── scripts/
│   ├── check.sh          # syntax + manifest + theme + override validation
│   ├── make_icons.py     # regenerates the PNG icons
│   └── fixtures/         # content-script test page (prints computed colors)
├── docs/                 # screenshots used by this README
└── build.sh              # produces dist/*.zip for Chrome and Firefox
```

## Adding a theme

Add an entry to the `THEMES` array in `src/themes.js`. Only a few colors are
required; the rest (hover states, inputs, code blocks, readable button text)
is derived automatically.

```js
{
  id: "mytheme",              // lowercase, unique, used in the DOM
  name: "My Theme",
  mode: "dark",               // or "light"
  palette: {
    bg: "#0b0f14",            // page background
    surface: "#111820",       // cards, header
    text: "#e6edf3",
    primary: "#00babc",
    border: "#1f2a35"
  }
}
```

Optional palette keys: `surface2`, `sidebar`, `muted`, `input`, `hover`,
`primaryFg`, `code`, `success`, `warning`, `danger`.

Then reload the extension. The popup and the theme CSS update automatically;
no other file needs editing.

## Development

```bash
./scripts/check.sh   # JS syntax, manifest, themes, hover + layout overrides
./build.sh           # dist/intra42-themes-{chrome,firefox}.zip
python3 scripts/make_icons.py
```

The fixture at `scripts/fixtures/e2e.html` loads the real `themes.js`,
`content.js` and `base.css` with a seeded cache and a fake project card, which
is handy for checking a change without logging in:

```bash
python3 -m http.server 8080
# http://localhost:8080/scripts/fixtures/e2e.html?theme=arcade&edges=square
# http://localhost:8080/scripts/fixtures/e2e.html?theme=paper
```

## Troubleshooting

- **Nothing changes on intra.42.fr** — confirm the URL starts with
  `https://intra.42.fr` (or a subdomain), reload the tab, and check that the
  extension is enabled. In Firefox, temporary add-ons disappear when the
  browser closes.
- **Project hover is still wrong** — the override lives in the "Hover variants"
  section of `src/base.css`. Include the page URL and the computed class list
  of the card when reporting it.
- **A calendar or project card is missing its styling** — add `?i42debug=1`
  (or `&i42debug=1`) to the page URL. The yellow panel reports detected
  calendar and project card counts. The console includes the detected route
  and candidate card details.
- **A card shows no XP badge** — the badge only appears when the card's text
  contains a real `XP`, `points` or `experience` value. Intra V3 marks rows only
  expose a score and a date, so there is nothing to show; a made-up value is
  never inserted. Send the page HTML if that page does expose XP elsewhere.
- **Cards are styled on the wrong page** — the redesign is scoped by
  `isProjectsListPage()` in `src/content.js` and only allows explicit project
  routes; the dashboard/home page (`/`) is excluded. Include the URL when
  reporting it.
- **A few elements are still light** — Intra is a moving target. Add a
  selector to `src/base.css`, always scoped to `html[data-i42-theme]`, and
  send a pull request. Please include the page URL and a screenshot.
- **A white flash on the very first visit** — the synchronous cache is empty
  until the first apply; subsequent loads are instant.
- **The theme is too dark / unreadable somewhere** — try another preset or an
  accent override. Colors are generated from a small palette, so contrast is
  consistent across pages.

## Privacy

The extension collects nothing and makes no network requests. It stores only:

```json
{
  "enabled": true,
  "theme": "arcade",
  "accent": null,
  "edges": "square"
}
```

in `chrome.storage.sync` (and a copy in the page's `localStorage` for the
flash-free first paint). Remove the extension to delete both.

## License

MIT — see [LICENSE](LICENSE).
