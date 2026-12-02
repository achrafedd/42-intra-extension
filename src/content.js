/*
 * Intra 42 Themes — content script.
 *
 * Runs at document_start. The theme is applied from a synchronous
 * localStorage cache before the first paint (so there is no white flash),
 * then reconciled with chrome.storage.sync.
 *
 * Variables are written with CSSOM (element.style.setProperty) instead of a
 * <style> element, so a strict page CSP cannot block them.
 */
(function () {
  "use strict";

  var I42 = globalThis.I42;
  if (!I42) {
    return;
  }

  /*
   * Always prefer the `chrome` namespace: it exists in Chrome and Firefox and
   * supports callbacks in both. Firefox's `browser` namespace is Promise-only,
   * which would silently ignore the callbacks used below.
   */
  var api = globalThis.chrome || globalThis.browser;

  var storage = null;
  try {
    storage = api && api.storage ? api.storage : null;
  } catch (err) {
    storage = null;
  }

  var CACHE_KEY = "__i42_theme_cache__";
  var DARK_MARKER = "data-i42-dark";
  var EDGES = ["round", "square"];
  var DEFAULTS = {
    enabled: true,
    theme: I42.defaultTheme,
    accent: null,
    edges: "round"
  };

  var state = {
    enabled: true,
    theme: I42.defaultTheme,
    accent: null,
    edges: "round"
  };

  /* Names of the inline custom properties currently applied to <html>. */
  var appliedProps = [];

  /* ------------------------------------------------------------------ */
  /* Helpers                                                             */
  /* ------------------------------------------------------------------ */

  function isHex(value) {
    return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);
  }

  function pick(value, allowed, fallback) {
    return allowed.indexOf(value) !== -1 ? value : fallback;
  }

  function sanitize(raw) {
    var out = {
      enabled: raw && raw.enabled !== false,
      theme: raw && typeof raw.theme === "string" ? raw.theme : DEFAULTS.theme,
      accent: raw && isHex(raw.accent) ? raw.accent.toLowerCase() : null,
      edges: pick(raw && raw.edges, EDGES, DEFAULTS.edges)
    };
    if (!I42.byId[out.theme]) {
      out.theme = DEFAULTS.theme;
    }
    return out;
  }

  /*
   * Game cards belong only on explicit My Projects / project-list routes,
   * including a Recommended card shown inside that list. The dashboard/home
   * page, profile pages with a Projects or Marks widget, and individual
   * project or subject detail pages are excluded. The fixture marker lets the local e2e
   * page simulate this without an intra.42.fr host.
   */
  function isProjectDetailPath() {
    var host = (window.location.hostname || "").toLowerCase();
    var path = window.location.pathname || "";
    var parts = path.split("/").filter(Boolean);
    if (host === "projects.intra.42.fr") {
      return parts.length >= 2 && parts[0] === "projects";
    }
    return (
      host === "intra.42.fr" &&
      parts.length >= 2 &&
      parts[0] === "projects"
    );
  }

  /* The dashboard/home root has a Projects widget but must stay untouched. */
  function isHomeDashboard() {
    var root = document.documentElement;
    if (root && root.getAttribute("data-i42-fixture-home") === "1") {
      return true;
    }
    var host = (window.location.hostname || "").toLowerCase();
    var path = window.location.pathname || "";
    return (
      host !== "projects.intra.42.fr" &&
      (path === "" || path === "/")
    );
  }

  function isProfileHost() {
    return location.hostname === "profile.intra.42.fr" || location.hostname === "profile-v3.intra.42.fr";
  }

  var PROJECT_LIST_HINT_SELECTOR = [
    '[class*="project-list"]',
    '[class*="projects-grid"]',
    '[class*="project-grid"]',
    ".projects",
    "[data-projects]",
    '[class*="my-projects"]',
    '[class*="recommend"]:not([class*="list"]):not([class*="grid"])',
    '[class*="suggest"]',
    '[class*="md:h-96"]',
    '[class*="h-96"]'
  ].join(",");

  function isProjectsHostPath() {
    var host = (window.location.hostname || "").toLowerCase();
    var path = window.location.pathname || "";

    /* The real My Projects list lives on the projects subdomain. */
    if (host === "projects.intra.42.fr") {
      return (
        path === "" ||
        path === "/" ||
        /^\/projects\/?$/.test(path) ||
        /^\/users\/[^/]+\/projects\/?$/.test(path)
      );
    }

    if (host === "intra.42.fr") {
      return /^\/projects\/?$/.test(path);
    }

    /* Explicit project routes only. Never the profile/home dashboard (`/`). */
    if (isProfileHost()) {
      return (
        /^\/projects\/?$/.test(path) ||
        /^\/users\/[^/]+\/projects\/?$/.test(path)
      );
    }

    return false;
  }

  /* Intra can render widgets inside open shadow roots. */
  function collectRoots(root, out) {
    if (!root || out.indexOf(root) !== -1) {
      return;
    }
    out.push(root);
    var nodes = root.querySelectorAll ? root.querySelectorAll("*") : [];
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].shadowRoot) {
        collectRoots(nodes[i].shadowRoot, out);
      }
    }
  }

  function queryAllDeep(selector) {
    var roots = [];
    collectRoots(document, roots);
    var found = [];
    for (var i = 0; i < roots.length; i++) {
      var nodes = roots[i].querySelectorAll(selector);
      for (var j = 0; j < nodes.length; j++) {
        found.push(nodes[j]);
      }
    }
    return found;
  }

  function hasProjectListHint() {
    try {
      if (queryAllDeep(PROJECT_LIST_HINT_SELECTOR).length) {
        return true;
      }
      /* Two or more real project links outside the nav is a strong signal
         that this is a project list, not a dashboard widget. */
      var links = queryAllDeep(PROJECT_LINK_SELECTOR);
      var visible = 0;
      for (var i = 0; i < links.length; i++) {
        if (!inNavigation(links[i])) {
          visible++;
        }
      }
      if (visible >= 2) {
        return true;
      }
      var headings = queryAllDeep(
        '[class*="uppercase"], h2, h3, [role="heading"]'
      );
      for (var h = 0; h < headings.length; h++) {
        var label = cleanText(headings[h]);
        if (
          !inNavigation(headings[h]) && (
            /^(?:my\s+)?(?:projects?|marks?|mes\s+projets?)\b/i.test(label) ||
            /recommended\s+projects?/i.test(label) ||
            /projets?\s+recommand/i.test(label)
          )
        ) {
          return true;
        }
      }
    } catch (err) {
      return false;
    }
    return false;
  }

  function isProjectsListPage() {
    var root = document.documentElement;
    if (root && root.getAttribute("data-i42-fixture-projects") === "1") {
      return true;
    }
    if (isProjectDetailPath() || isHomeDashboard()) {
      return false;
    }
    if (isProfileHost()) {
      return isProjectsHostPath();
    }
    return isProjectsHostPath() || hasProjectListHint();
  }

  function syncProjectsAttr(html) {
    var value = isProjectsListPage() ? "levels" : null;
    if (value) {
      if (html.getAttribute("data-i42-projects") !== value) {
        html.setAttribute("data-i42-projects", value);
      }
    } else if (html.hasAttribute("data-i42-projects")) {
      html.removeAttribute("data-i42-projects");
    }
  }

  function setLayoutAttrs(html) {
    var attrs = {
      "data-i42-edges": state.edges === "round" ? null : state.edges,
      /* No sidebar option: the original left nav is never touched. */
      "data-i42-sidebar": null,
      /* Game cards only on the projects list; no layout toggle. */
      "data-i42-projects": isProjectsListPage() ? "levels" : null
    };
    Object.keys(attrs).forEach(function (name) {
      if (attrs[name] === null) {
        html.removeAttribute(name);
      } else if (html.getAttribute(name) !== attrs[name]) {
        html.setAttribute(name, attrs[name]);
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* My Projects game cards                                             */
  /*                                                                    */
  /* Only the projects list is enhanced. Existing nodes keep their DOM   */
  /* position and handlers; a details anchor is added on legacy pages    */
  /* only when a real subject URL exists. The sidebar is left untouched. */
  /* ------------------------------------------------------------------ */

  /* Kept only so an old dock injected by a previous build is cleaned up. */
  var DOCK_ID = "i42-bottom-dock";
  var dockSignature = "";

  /*
   * Individual project rows only. Deliberately excludes page-level wrappers
   * such as `#project-list` or `.projects-page`; those produced one giant card.
   */
  var CARD_SELECTOR = [
    '[class~="project"]',
    '[class~="project-item"]',
    '[class~="project-card"]',
    '[class~="project-row"]',
    '[class*="project-card"]',
    '[class*="project-tile"]',
    '[class*="project-item"]',
    '[class*="project-box"]',
    '[class*="project-block"]',
    '[class*="project-row"]',
    '[class*="project-list-item"]',
    /* Recommended/suggested cards shown inside the My Projects page. */
    '[class*="recommend"]:not([class*="list"]):not([class*="grid"])',
    '[class*="suggest"]',
    '[class*="quest-card"]',
    /* Intra V3 project rows (the Projects/Marks widget). */
    '[class*="hover:bg-gray-300"]',
    'li[class*="project"]',
    'article[class*="project"]',
    "[data-project]",
    "[data-subject]",
    "[data-href]",
    "[data-url]"
  ].join(",");
  /* Generic row hosts, used only when a real project link sits inside them. */
  var PROJECT_HOST_SELECTOR =
    CARD_SELECTOR +
    ', li, tr, article, [class*="card"], [class*="item"], [class*="module"], [class*="row"]';
  var CONTROLS_SELECTOR = [
    "button",
    '[role="button"]',
    "a.btn",
    'a[class*="btn"]',
    "a[href]",
    "[data-subject]",
    "[data-href]",
    "[data-url]"
  ].join(",");
  var PROJECT_LINK_SELECTOR = [
    'a[href*="/projects/"]',
    'a[href*="projects_users"]',
    '[data-subject*="/projects/"]',
    '[data-href*="/projects/"]',
    '[data-url*="/projects/"]'
  ].join(",");
  var REGISTER_RE = /register|inscri|join|enroll|accept|rejoindre/i;
  var DETAILS_RE = /subject|details|description|fiche|sujet|about|voir|see|open/i;
  var NOT_A_TITLE_RE =
    /^(?:in\s*progress|en\s*cours|projects?|mes\s+projets?|marks?|notes?|recommended(?:\s+project)?|projet\s+recommand[eé]|accept\s+quest|quest\s+details)$/i;
  var XP_RE = /(\d[\d\s.,]*)\s*(?:xp|points?|exp(?:erience)?)\b/i;
  var INFO_RES = [
    /\b(\d+\s*(?:h|hrs?|hours?|d|days?|w|weeks?))\b/i,
    /\b(easy|medium|hard|beginner|intermediate|advanced)\b/i,
    /\b(group|solo|individual|team)\b/i,
    /\brank\s*\d+\b/i,
    /\b(\d{1,3}%)\b/,
    /\b(\d+\s*(?:day|days|week|weeks|month|months)\s+ago)\b/i,
    /\b(pending|in progress|validated|failed)\b/i
  ];

  /* Records of cards we touched, so disabling the extension is clean. */
  var enhancedCards = [];
  var enhanceScheduled = false;
  var cardObserver = null;
  var observerRoot = null;

  /* Same-origin metadata cache for Home Project cards on projects.intra.42.fr. */
  var META_CACHE_KEY = "__i42_project_meta_v3__";
  var META_TTL_OK = 24 * 60 * 60 * 1000;
  var META_TTL_MISS = 15 * 60 * 1000;
  var RECOMMENDED_HEADING_RE = /recommended\s+projects?|projets?\s+recommand/i;
  var OPEN_TEAMS_HEADING_RE = /open\s+teams?|équipes?\s+ouvertes?/i;
  var OPEN_TEAM_STATUS_RE = /^(?:subscribed|in progress|evaluation needed|validated|failed)$/i;
  var pendingMetaFetches = Object.create(null);

  function cleanText(node) {
    return (node.textContent || "").replace(/\s+/g, " ").trim();
  }

  /* Quote a value so it can be used as a CSS `content` string. */
  function quoteCss(value) {
    return (
      '"' +
      String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"') +
      '"'
    );
  }

  function findByText(card, re, exclude) {
    var nodes = card.querySelectorAll(
      'button, a[role="button"], a.btn, a[class*="btn"], a[href], [role="menuitem"]'
    );
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (node === exclude || isRecNode(node)) {
        continue;
      }
      var label = cleanText(node);
      if (label && re.test(label)) {
        return node;
      }
    }
    return null;
  }

  function findByHref(card, re, exclude) {
    var links = card.querySelectorAll("a[href]");
    for (var i = 0; i < links.length; i++) {
      if (
        links[i] !== exclude &&
        !isRecNode(links[i]) &&
        re.test(links[i].getAttribute("href") || "")
      ) {
        return links[i];
      }
    }
    return null;
  }

  function isRecNode(node) {
    if (!node) {
      return false;
    }
    if (node.classList && node.classList.contains("i42-rec-ui")) {
      return true;
    }
    return !!closestMatch(node, ".i42-rec-ui");
  }

  function cleanNativeText(root) {
    var parts = [];
    function walk(node) {
      if (!node) {
        return;
      }
      if (node.nodeType === 3) {
        parts.push(node.nodeValue || "");
        return;
      }
      if (node.nodeType === 1) {
        if (node.classList && node.classList.contains("i42-rec-ui")) {
          return;
        }
        var child = node.firstChild;
        while (child) {
          walk(child);
          child = child.nextSibling;
        }
      }
    }
    walk(root);
    return parts.join(" ").replace(/\s+/g, " ").trim();
  }

  function findTitle(card, accept, details) {
    /* The project link is the name. Generic headings like “In Progress” must
       never be promoted to the quest title on a page-level container. */
    var groups = [
      'a[href*="projects_users"]',
      'a[href*="/projects/"]',
      'strong, b, h1, h2, h3, h4, [class*="title"], [class*="name"]',
      "p, span"
    ];
    for (var g = 0; g < groups.length; g++) {
      var nodes = card.querySelectorAll(groups[g]);
      for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        var label = cleanText(node);
        if (
          label &&
          label.length < 80 &&
          node !== accept &&
          node !== details &&
          !isRecNode(node) &&
          !REGISTER_RE.test(label) &&
          !DETAILS_RE.test(label) &&
          !NOT_A_TITLE_RE.test(label)
        ) {
          return node;
        }
      }
    }
    return null;
  }

  function subjectUrl(card, details) {
    if (details && details.getAttribute("href")) {
      return details.getAttribute("href");
    }
    var linked = findByHref(card, /subject|sujet|fiche|\/projects\//i, null);
    if (linked) {
      return linked.getAttribute("href");
    }
    var dataLinks = card.querySelectorAll
      ? card.querySelectorAll("[data-subject], [data-href], [data-url]")
      : [];
    for (var i = 0; i < dataLinks.length; i++) {
      var value =
        dataLinks[i].getAttribute("data-subject") ||
        dataLinks[i].getAttribute("data-href") ||
        dataLinks[i].getAttribute("data-url");
      if (value && /subject|sujet|fiche|\/projects\//i.test(value)) {
        return value;
      }
    }
    if (card.tagName === "A" && card.getAttribute("href")) {
      return card.getAttribute("href");
    }
    return (
      card.getAttribute("data-subject") ||
      card.getAttribute("data-href") ||
      card.getAttribute("data-url") ||
      null
    );
  }

  function infoChips(text) {
    var chips = [];
    for (var i = 0; i < INFO_RES.length; i++) {
      var match = text.match(INFO_RES[i]);
      var value = match && match[1];
      if (value && chips.indexOf(value) === -1) {
        chips.push(value);
      }
    }
    /* 42 home page cards carry their state in data-status rather than text. */
    var statusMatch = text.match(
      /\b(in progress|evaluation needed|subscribed|recommended|validated|failed|pending)\b/i
    );
    if (statusMatch && chips.indexOf(statusMatch[0]) === -1) {
      chips.push(statusMatch[0]);
    }
    return chips;
  }

  /*
   * Some project lists expose XP as a bare number in a dedicated column
   * (`.project-experience`, `data-xp`, …) instead of "1200 XP" text. Read that
   * column so the badge still appears, without inventing a value.
   */
  function findXpColumn(card) {
    var nodes = [card].concat(Array.from(card.querySelectorAll(
      '[data-xp], [data-experience], [data-points], [class*="experience"], [class*="points"], [class*="xp"], [title*="XP"], [title*="points"]'
    )));
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (isInjectedAction(node)) {
        continue;
      }
      var className = String(node.className || "");
      var direct =
        node.getAttribute("data-xp") ||
        node.getAttribute("data-experience") ||
        node.getAttribute("data-points");
      var titleAttr = node.getAttribute("title") || "";
      var candidate = direct;
      if (!candidate && /\b(?:xp|exp|experience|points?)\b/i.test(className)) {
        candidate = cleanText(node);
      }
      if (!candidate && /(?:xp|points?|experience)/i.test(titleAttr)) {
        candidate = titleAttr;
      }
      if (!candidate) {
        continue;
      }
      var number = String(candidate).match(/\d[\d\s.,]*/);
      if (number) {
        return {
          value: number[0].replace(/[\s.,]/g, ""),
          node: node === card ? null : node
        };
      }
    }
    return null;
  }

  /*
   * Copy the metadata into the card chrome, then hide the original line so the
   * card does not show the same XP/date/difficulty text twice. Only plain leaf
   * nodes are hidden; titles, links, buttons and status badges keep their place.
   */
  function hideNativeMeta(card, chips, title, accept, details, xpNode) {
    var hidden = [];
    var candidates = card.querySelectorAll("div, p, span, small, em, i, b, strong");
    var statusRe =
      /^(?:validated|failed|in progress|evaluation needed|subscribed|recommended|pending)$/i;

    for (var i = 0; i < candidates.length; i++) {
      var node = candidates[i];
      if (!node || node === title || node === accept || node === details) {
        continue;
      }
      if (isRecNode(node)) {
        continue;
      }
      if (xpNode && node === xpNode) {
        node.classList.add("i42-native-meta");
        hidden.push(node);
        continue;
      }
      if (title && (node.contains(title) || title.contains(node))) {
        continue;
      }
      if (node.querySelector("a, button, [role='button'], svg, img, input, select, textarea")) {
        continue;
      }
      var label = cleanText(node);
      if (!label || label.length > 120 || statusRe.test(label)) {
        continue;
      }
      var duplicate = XP_RE.test(label);
      if (!duplicate) {
        for (var c = 0; c < chips.length; c++) {
          if (label.toLowerCase().indexOf(chips[c].toLowerCase()) !== -1) {
            duplicate = true;
            break;
          }
        }
      }
      if (duplicate) {
        node.classList.add("i42-native-meta");
        hidden.push(node);
      }
    }
    return hidden;
  }

  /* ------------------------------------------------------------------ */
  /* Recommended project cards (projects.intra.42.fr)                    */
  /* ------------------------------------------------------------------ */

  function readMetaCache() {
    try {
      var raw = localStorage.getItem(META_CACHE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (err) {
      return {};
    }
  }

  function writeMetaCache(cache) {
    try {
      localStorage.setItem(META_CACHE_KEY, JSON.stringify(cache));
    } catch (err) {
      /* Storage may be full or restricted. */
    }
  }

  function metaCacheKey(url) {
    try {
      var parsed = new URL(url, window.location.origin);
      return parsed.pathname.replace(/\/+$/, "") || "/";
    } catch (err) {
      return String(url || "");
    }
  }

  function getCachedMeta(url) {
    var key = metaCacheKey(url);
    var cache = readMetaCache();
    var entry = cache && cache[key];
    if (!entry || typeof entry.ts !== "number") {
      return null;
    }
    var ttl = entry.xp || entry.subjectUrl || entry.description ? META_TTL_OK : META_TTL_MISS;
    if (Date.now() - entry.ts > ttl) {
      return null;
    }
    return entry;
  }

  function setCachedMeta(url, meta) {
    var key = metaCacheKey(url);
    var cache = readMetaCache();
    cache[key] = {
      ts: Date.now(),
      xp: meta.xp || null,
      subtitle: meta.subtitle || null,
      description: meta.description || null,
      projectPageUrl: meta.projectPageUrl || null,
      subjectUrl: meta.subjectUrl || null,
      acceptUrl: meta.acceptUrl || null
    };
    writeMetaCache(cache);
  }

  function resolveHttpUrl(href) {
    if (!href) {
      return null;
    }
    try {
      var resolved = new URL(href, window.location.origin);
      if (resolved.protocol === "http:" || resolved.protocol === "https:") {
        return resolved.href;
      }
    } catch (err) {
      return null;
    }
    return null;
  }

  function extractXpFromDoc(root) {
    if (!root) {
      return null;
    }
    var prioritySelectors = [
      "[data-xp]",
      "[data-experience]",
      "[data-points]",
      '[class*="xp"]',
      '[class*="experience"]',
      ".project-header",
      ".project-desc",
      ".project-summary",
      ".project-info",
      ".project-main-header"
    ];
    for (var s = 0; s < prioritySelectors.length; s++) {
      var nodes = root.querySelectorAll(prioritySelectors[s]);
      for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        if (inNavigation(node)) {
          continue;
        }
        var attr =
          node.getAttribute("data-xp") ||
          node.getAttribute("data-experience") ||
          node.getAttribute("data-points");
        var text = attr || cleanText(node);
        var match =
          text.match(XP_RE) ||
          text.match(/\b(?:xp|experience)\s*:?\s*(\d[\d\s.,]*)/i) ||
          (attr ? text.match(/(\d[\d\s.,]*)/) : null);
        if (match) {
          var digits = match[1].replace(/[\s.,]/g, "");
          if (parseInt(digits, 10) > 0) {
            return digits;
          }
        }
      }
    }

    var fallbackNodes = root.querySelectorAll("h1, h2, h3, h4, span, small, b, strong, p, li, div");
    for (var j = 0; j < fallbackNodes.length; j++) {
      var el = fallbackNodes[j];
      if (inNavigation(el) || el.children.length > 3) {
        continue;
      }
      var label = cleanText(el);
      if (!label || label.length > 80) {
        continue;
      }
      var m = label.match(XP_RE) || label.match(/\b(?:xp|experience)\s*:?\s*(\d[\d\s.,]*)/i);
      if (m) {
        var val = m[1].replace(/[\s.,]/g, "");
        if (parseInt(val, 10) > 0) {
          return val;
        }
      }
    }
    return null;
  }

  function extractSubtitleFromDoc(root) {
    if (!root) {
      return "CORE QUEST";
    }
    var badgeNodes = root.querySelectorAll(
      '[class*="cursus"], .project-desc-item, .badge, .label, small'
    );
    for (var i = 0; i < badgeNodes.length; i++) {
      var node = badgeNodes[i];
      if (inNavigation(node)) {
        continue;
      }
      var text = cleanText(node);
      if (!text || text.length > 32) {
        continue;
      }
      if (/42cursus|\bcore\b/i.test(text)) {
        return "CORE QUEST";
      }
    }
    var rootText = cleanText(root).slice(0, 600);
    var chips = infoChips(rootText);
    if (chips.length) {
      return chips.slice(0, 2).join(" · ").toUpperCase();
    }
    return "RECOMMENDED QUEST";
  }

  function truncateDescription(text, maxLen) {
    var cleaned = String(text || "").replace(/\s+/g, " ").trim();
    if (!cleaned) {
      return null;
    }
    if (cleaned.length <= maxLen) {
      return cleaned;
    }
    var cut = cleaned.slice(0, maxLen - 1);
    var lastSpace = cut.lastIndexOf(" ");
    if (lastSpace > maxLen * 0.6) {
      cut = cut.slice(0, lastSpace);
    }
    return cut.replace(/[.,;:!?-]+$/, "") + "…";
  }

  function extractDescriptionFromDoc(root) {
    if (!root) {
      return null;
    }
    var selectors = [
      "[data-description]",
      ".project-description",
      ".project-desc-item",
      '[class*="project-desc"]',
      '[class*="description"]',
      "#project-show p",
      ".project-summary p",
      ".page-content p",
      "main p"
    ];
    var skipRe =
      /^(?:in\s*progress|evaluation\s*needed|subscribed|recommended|validated|failed|subscribe|register|subject|42cursus|\d+\s*xp)$/i;
    for (var s = 0; s < selectors.length; s++) {
      var nodes = root.querySelectorAll(selectors[s]);
      for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        if (
          inNavigation(node) ||
          closestMatch(node, "footer, .legal-mentions, form")
        ) {
          continue;
        }
        var raw = node.getAttribute("data-description") || cleanText(node);
        if (!raw || raw.length < 18) {
          continue;
        }
        if (skipRe.test(raw) || (XP_RE.test(raw) && raw.length < 30)) {
          continue;
        }
        return truncateDescription(raw, 115);
      }
    }
    return null;
  }

  function parseProjectPageMeta(html, projectUrl) {
    var meta = {
      xp: null,
      subtitle: "RECOMMENDED QUEST",
      description: null,
      projectPageUrl: null,
      subjectUrl: null,
      acceptUrl: projectUrl
    };
    if (!html || typeof DOMParser === "undefined") {
      return meta;
    }
    try {
      var doc = new DOMParser().parseFromString(html, "text/html");
      var root = doc.querySelector(".page-content, main, #project-show") || doc.body;
      if (!root) {
        return meta;
      }
      meta.xp = extractXpFromDoc(root);
      meta.subtitle = extractSubtitleFromDoc(root);
      meta.description = extractDescriptionFromDoc(root);

      var anchors = root.querySelectorAll("a[href]");
      var fallbackSubject = null;
      for (var i = 0; i < anchors.length; i++) {
        var a = anchors[i];
        if (inNavigation(a) || closestMatch(a, "footer, .legal-mentions")) {
          continue;
        }
        var href = a.getAttribute("href") || "";
        var label = cleanText(a);
        if (!meta.projectPageUrl && /\/projects\/[^/?#]+/i.test(href)) {
          var candidateProject = resolveHttpUrl(href);
          if (candidateProject && candidateProject !== projectUrl) {
            meta.projectPageUrl = candidateProject;
          }
        }
        if (/\.pdf(?:[?#]|$)/i.test(href)) {
          meta.subjectUrl = resolveHttpUrl(href);
          break;
        }
        if (
          !fallbackSubject &&
          (/subject|sujet/i.test(href) || /\b(?:subject|sujet|pdf)\b/i.test(label))
        ) {
          fallbackSubject = resolveHttpUrl(href);
        }
      }
      if (!meta.subjectUrl && fallbackSubject) {
        meta.subjectUrl = fallbackSubject;
      }

      for (var j = 0; j < anchors.length; j++) {
        var link = anchors[j];
        if (inNavigation(link)) {
          continue;
        }
        var linkHref = link.getAttribute("href") || "";
        var linkText = cleanText(link);
        var method = (link.getAttribute("data-method") || "").toLowerCase();
        if (
          method !== "post" &&
          method !== "delete" &&
          (/subscribe|register/i.test(linkHref) || REGISTER_RE.test(linkText))
        ) {
          meta.acceptUrl = resolveHttpUrl(linkHref) || projectUrl;
          break;
        }
      }
    } catch (err) {
      /* Keep defaults if page structure cannot be parsed. */
    }
    return meta;
  }

  function mergeProjectMeta(base, extra) {
    if (!extra) {
      return base;
    }
    return {
      xp: base.xp || extra.xp || null,
      subtitle:
        base.subtitle && base.subtitle !== "RECOMMENDED QUEST"
          ? base.subtitle
          : extra.subtitle || base.subtitle || null,
      description: base.description || extra.description || null,
      projectPageUrl: base.projectPageUrl || extra.projectPageUrl || null,
      subjectUrl: base.subjectUrl || extra.subjectUrl || null,
      acceptUrl: base.acceptUrl || extra.acceptUrl || null
    };
  }

  function fetchProjectMeta(projectUrl) {
    if (
      typeof fetch !== "function" ||
      (window.location.protocol !== "http:" && window.location.protocol !== "https:") ||
      window.location.hostname.toLowerCase() !== "projects.intra.42.fr"
    ) {
      return;
    }
    var resolved = resolveHttpUrl(projectUrl);
    if (!resolved) {
      return;
    }
    try {
      if (new URL(resolved).origin !== window.location.origin) {
        return;
      }
    } catch (err) {
      return;
    }
    var key = metaCacheKey(resolved);
    if (pendingMetaFetches[key]) {
      return;
    }
    pendingMetaFetches[key] = true;
    fetch(resolved, { credentials: "same-origin" })
      .then(function (res) {
        if (!res || !res.ok) {
          throw new Error("HTTP " + (res ? res.status : "0"));
        }
        return res.text();
      })
      .then(function (html) {
        var meta = parseProjectPageMeta(html, resolved);
        /* Team pages (/cursus-slug/login) often link back to /projects/slug for XP & subject. */
        if (
          meta.projectPageUrl &&
          meta.projectPageUrl !== resolved &&
          (!meta.xp || !meta.description || !meta.subjectUrl)
        ) {
          return fetch(meta.projectPageUrl, { credentials: "same-origin" })
            .then(function (res2) {
              if (!res2 || !res2.ok) {
                return meta;
              }
              return res2.text().then(function (html2) {
                return mergeProjectMeta(
                  meta,
                  parseProjectPageMeta(html2, meta.projectPageUrl)
                );
              });
            })
            .catch(function () {
              return meta;
            });
        }
        return meta;
      })
      .then(function (finalMeta) {
        setCachedMeta(resolved, finalMeta);
        delete pendingMetaFetches[key];
        scheduleEnhance();
      })
      .catch(function () {
        setCachedMeta(resolved, {});
        delete pendingMetaFetches[key];
      });
  }

  function rowSectionHeadingText(card) {
    var row = closestMatch(card, ".row");
    if (!row) {
      return "";
    }
    var prev = row.previousElementSibling;
    while (prev) {
      if (/^H[1-6]$/.test(prev.tagName)) {
        return cleanText(prev);
      }
      if (prev.classList && prev.classList.contains("row")) {
        break;
      }
      prev = prev.previousElementSibling;
    }
    return "";
  }

  function getHomeCardKind(card) {
    if (!card || !card.querySelector) {
      return null;
    }
    var box = card.classList.contains("project-status-box")
      ? card
      : card.querySelector(".project-status-box");
    if (!box) {
      return null;
    }
    var status = (box.getAttribute("data-status") || "").trim();
    if (status && OPEN_TEAM_STATUS_RE.test(status)) {
      return "open-team";
    }
    if (status && /^recommended$/i.test(status)) {
      return "recommended";
    }
    var heading = rowSectionHeadingText(card);
    if (OPEN_TEAMS_HEADING_RE.test(heading)) {
      return "open-team";
    }
    if (RECOMMENDED_HEADING_RE.test(heading)) {
      return "recommended";
    }
    return null;
  }

  function isRecommendedProjectCard(card) {
    return !!getHomeCardKind(card);
  }

  function clearRecommendedCard(record) {
    if (!record || !record.rec) {
      return;
    }
    var rec = record.rec;
    record.card.classList.remove("i42-rec-card", "i42-rec-team");
    if (rec.frame) {
      rec.frame.classList.remove("i42-rec-frame");
    }
    if (rec.box) {
      rec.box.classList.remove("i42-rec-body");
    }
    if (rec.nodes) {
      for (var i = 0; i < rec.nodes.length; i++) {
        if (rec.nodes[i] && rec.nodes[i].parentNode) {
          rec.nodes[i].parentNode.removeChild(rec.nodes[i]);
        }
      }
    }
    if (rec.row && !rec.row.querySelector(".i42-rec-card")) {
      rec.row.classList.remove("i42-rec-row");
    }
    record.rec = null;
  }

  function syncRecommendedCard(card, record, xpDigits, chips, cardKind) {
    var box = card.classList.contains("project-status-box")
      ? card
      : card.querySelector(".project-status-box");
    var frame = card.querySelector(".project-summary") || box;
    var row = closestMatch(card, ".row");
    var rawUrl = subjectUrl(card, null);
    var projectHref = resolveHttpUrl(rawUrl) || rawUrl || "#";
    var isOpenTeam = cardKind === "open-team";

    var cached = rawUrl ? getCachedMeta(rawUrl) : null;
    if (!xpDigits && !cached && rawUrl) {
      fetchProjectMeta(rawUrl);
    }

    var effectiveXp = xpDigits || (cached && cached.xp) || null;
    var nativeStatus = box ? box.querySelector("small:not(.i42-rec-ui)") : null;
    var nativeStatusText = nativeStatus ? cleanText(nativeStatus) : "";
    var subtitleText = isOpenTeam
      ? (nativeStatusText || (chips && chips[0]) || "Open team")
      : (cached && cached.subtitle) ||
        (chips && chips.length ? chips.slice(0, 2).join(" · ") : "Recommended");
    var domDesc = card.getAttribute("data-description") || (box && box.getAttribute("data-description"));
    var descText = truncateDescription(domDesc || (cached && cached.description), 115);
    var acceptTarget = isOpenTeam ? projectHref : (cached && cached.acceptUrl) || projectHref;
    var subjectTarget =
      (cached && (cached.subjectUrl || cached.projectPageUrl)) || projectHref;

    card.classList.add("i42-rec-card");
    if (isOpenTeam) {
      card.classList.add("i42-rec-team");
    } else {
      card.classList.remove("i42-rec-team");
    }
    if (frame) {
      frame.classList.add("i42-rec-frame");
    }
    if (box) {
      box.classList.add("i42-rec-body");
    }
    if (row) {
      row.classList.add("i42-rec-row");
    }

    var host = box || card;
    var rec = record.rec;
    if (!rec || !host.contains(rec.actions)) {
      clearRecommendedCard(record);
      card.classList.add("i42-rec-card");
      if (isOpenTeam) {
        card.classList.add("i42-rec-team");
      }
      if (frame) {
        frame.classList.add("i42-rec-frame");
      }
      if (box) {
        box.classList.add("i42-rec-body");
      }
      if (row) {
        row.classList.add("i42-rec-row");
      }

      var subtitle = document.createElement("div");
      subtitle.className = "i42-rec-subtitle i42-rec-ui";

      var desc = document.createElement("div");
      desc.className = "i42-rec-desc i42-rec-ui";

      var spacer = document.createElement("div");
      spacer.className = "i42-rec-spacer i42-rec-ui";
      spacer.setAttribute("aria-hidden", "true");

      var reward = document.createElement("div");
      reward.className = "i42-rec-reward i42-rec-ui";
      var xpVal = document.createElement("span");
      xpVal.className = "i42-rec-xp-val";
      reward.appendChild(xpVal);

      var actions = document.createElement("div");
      actions.className = "i42-rec-actions i42-rec-ui";

      var btnAccept = document.createElement("button");
      btnAccept.type = "button";
      btnAccept.className = "i42-rec-btn i42-rec-btn-accept i42-rec-ui";
      btnAccept.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        var target = btnAccept.getAttribute("data-i42-href");
        if (target && target !== "#") {
          window.location.assign(target);
        }
      });

      var btnSubject = document.createElement("button");
      btnSubject.type = "button";
      btnSubject.className = "i42-rec-btn i42-rec-btn-subject i42-rec-ui";
      btnSubject.textContent = "View subject";
      btnSubject.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        var target = btnSubject.getAttribute("data-i42-href");
        var isExternalPdf = btnSubject.getAttribute("data-i42-external") === "1";
        if (target && target !== "#") {
          if (isExternalPdf) {
            window.open(target, "_blank", "noopener,noreferrer");
          } else {
            window.location.assign(target);
          }
        }
      });

      actions.appendChild(btnAccept);
      actions.appendChild(btnSubject);

      host.appendChild(subtitle);
      host.appendChild(desc);
      host.appendChild(reward);
      host.appendChild(actions);

      rec = {
        frame: frame,
        box: box,
        row: row,
        subtitle: subtitle,
        desc: desc,
        xpVal: xpVal,
        reward: reward,
        actions: actions,
        btnAccept: btnAccept,
        btnSubject: btnSubject,
        nodes: [subtitle, desc, reward, actions]
      };
      record.rec = rec;
    }

    rec.subtitle.textContent = subtitleText;
    if (descText) {
      rec.desc.textContent = descText;
      rec.desc.classList.remove("is-empty");
    } else {
      rec.desc.textContent = "";
      rec.desc.classList.add("is-empty");
    }
    rec.xpVal.textContent = effectiveXp ? effectiveXp + " XP" : "";
    rec.reward.hidden = !effectiveXp;
    rec.btnAccept.textContent = isOpenTeam ? "Open team" : "Register";
    rec.btnAccept.setAttribute("data-i42-href", acceptTarget);
    rec.btnSubject.setAttribute("data-i42-href", subjectTarget);
    rec.btnSubject.setAttribute(
      "data-i42-external",
      cached && cached.subjectUrl && cached.subjectUrl !== projectHref ? "1" : "0"
    );
  }

  /*
   * Style an existing card in place. Existing nodes keep their position and
   * handlers. A details anchor and a register fallback are appended only when
   * a real project URL exists; no existing node is ever re-parented.
   */
  function markCard(card) {
    var cardKind = getHomeCardKind(card);
    var recommended = !!cardKind;
    var accept = findByText(card, REGISTER_RE, null);
    if (!accept) {
      accept = findByHref(card, /register|inscri|join|enroll/i, null);
    }
    /* Never turn the project-name link into the details link: that would hide
       the name. Only an explicitly labelled subject/details link counts. */
    var details = findByText(card, DETAILS_RE, accept);
    if (!details) {
      details = findByHref(card, /subject|sujet|fiche|description/i, accept);
    }

    /*
     * Append (never move or remove) a real anchor when the card exposes a
     * subject/project URL but has no explicit details link. Keeping it as a
     * normal DOM node preserves every existing React handler; the observer
     * simply adds it again if a re-render drops it.
     */
    var injected = null;
    if (!recommended && !details && !/^(A|BUTTON)$/.test(card.tagName)) {
      var url = subjectUrl(card, null);
      if (url) {
        injected = document.createElement("a");
        injected.href = url;
        injected.className = "i42-details i42-injected";
        injected.textContent = "Quest details";
        /* Tables cannot contain a bare anchor; use the first cell instead. */
        var host = card.tagName === "TR" ? card.querySelector("td") : card;
        (host || card).appendChild(injected);
        details = injected;
      }
    }

    /*
     * Rows without a native register control (V3 marks list, recommended
     * rows) still get a real registration action. It points at the project
     * page, so clicking it preserves the normal Intra flow.
     */
    var fallbackAccept =
      accept && accept.classList && accept.classList.contains("i42-accept-fallback")
        ? accept
        : null;
    if (!recommended && !accept && !/^(A|BUTTON)$/.test(card.tagName)) {
      var acceptUrl = subjectUrl(card, details);
      if (acceptUrl) {
        fallbackAccept = document.createElement("a");
        fallbackAccept.href = acceptUrl;
        fallbackAccept.className = "i42-accept i42-accept-fallback";
        fallbackAccept.textContent = "Register";
        var acceptHost = card.tagName === "TR" ? card.querySelector("td") : card;
        (acceptHost || card).appendChild(fallbackAccept);
        accept = fallbackAccept;
      }
    }

    var title = findTitle(card, accept, details);

    /* When no real URL was available, the project-name link itself gets a
       CSS-only action label while its name stays visible. */
    var acceptLink = null;
    if (!recommended && !accept && !fallbackAccept) {
      if (title && title.tagName === "A" && title.getAttribute("href")) {
        acceptLink = title;
      } else if (card.tagName === "A" && card.getAttribute("href")) {
        acceptLink = card;
      }
    }

    /*
     * Read XP/info after the title is known and remove the title from the
     * scanned text. Otherwise a name such as "Exam Rank 05" would be read as
     * part of the XP value ("05 800 XP").
     */
    var text = cleanNativeText(card);
    var status = card.getAttribute("data-status");
    if (status) {
      text += " " + status;
    }
    if (title) {
      var titleText = cleanText(title);
      if (titleText) {
        text = text.replace(titleText, " ");
      }
    }
    var match = text.match(XP_RE);
    var chips = infoChips(text);
    var xpColumn = match ? null : findXpColumn(card);
    var xpDigits = match
      ? match[1].replace(/[\s.,]/g, "")
      : xpColumn
        ? xpColumn.value
        : null;

    if (!xpDigits && !chips.length && !accept && !details && !title) {
      return;
    }

    var xpValue = xpDigits ? quoteCss(xpDigits + " XP") : null;
    var infoValue = chips.length ? quoteCss(chips.join(" · ")) : null;
    var hidden = hideNativeMeta(
      card,
      chips,
      title,
      accept,
      details,
      xpColumn ? xpColumn.node : null
    );

    var cachedRecMeta = recommended ? getCachedMeta(subjectUrl(card, null) || "") : null;
    var recKey = recommended
      ? [
          cardKind,
          xpDigits || (cachedRecMeta && cachedRecMeta.xp) || "",
          (cachedRecMeta && cachedRecMeta.subtitle) || "",
          card.getAttribute("data-description") || (cachedRecMeta && cachedRecMeta.description) || "",
          (cachedRecMeta && cachedRecMeta.projectPageUrl) || "",
          (cachedRecMeta && cachedRecMeta.subjectUrl) || "",
          (cachedRecMeta && cachedRecMeta.acceptUrl) || ""
        ].join("|")
      : "";

    var record = card.__i42Record;
    if (
      record &&
      record.recommended === recommended &&
      record.recKey === recKey &&
      record.xp === xpValue &&
      record.info === infoValue &&
      record.accept === accept &&
      record.fallback === fallbackAccept &&
      record.details === details &&
      record.title === title &&
      record.acceptLink === acceptLink &&
      record.hidden.length === hidden.length &&
      record.hidden.every(function (node) {
        return (
          document.documentElement.contains(node) &&
          node.classList.contains("i42-native-meta")
        );
      }) &&
      card.classList.contains("i42-quest") &&
      (!recommended || card.classList.contains("i42-rec-card")) &&
      (!accept || accept.classList.contains("i42-accept")) &&
      (!details || details.classList.contains("i42-details")) &&
      (!title || title.classList.contains("i42-quest-title")) &&
      (!acceptLink || acceptLink.classList.contains("i42-accept-link"))
    ) {
      return;
    }

    if (!record) {
      record = {
        card: card,
        props: [],
        accept: null,
        fallback: null,
        details: null,
        title: null,
        acceptLink: null,
        injected: null,
        hidden: [],
        xp: null,
        info: null,
        recommended: false,
        recKey: "",
        rec: null
      };
      card.__i42Record = record;
      enhancedCards.push(record);
    }

    if (record.accept && record.accept !== accept && record.accept !== record.fallback) {
      record.accept.classList.remove("i42-accept", "i42-register");
    }
    if (record.fallback && record.fallback !== fallbackAccept && record.fallback.parentNode) {
      record.fallback.parentNode.removeChild(record.fallback);
    }
    if (record.details && record.details !== details && record.details !== record.injected) {
      record.details.classList.remove("i42-details");
    }
    if (record.title && record.title !== title) {
      record.title.classList.remove("i42-quest-title");
    }
    if (record.acceptLink && record.acceptLink !== acceptLink) {
      record.acceptLink.classList.remove("i42-accept-link");
    }
    if (record.injected && record.injected !== details && record.injected.parentNode) {
      record.injected.parentNode.removeChild(record.injected);
    }
    for (var h = 0; h < record.hidden.length; h++) {
      if (hidden.indexOf(record.hidden[h]) === -1) {
        record.hidden[h].classList.remove("i42-native-meta");
      }
    }

    for (var i = 0; i < record.props.length; i++) {
      card.style.removeProperty(record.props[i]);
    }
    record.props = [];

    if (!recommended && xpValue) {
      card.style.setProperty("--i42-quest-xp", xpValue, "important");
      record.props.push("--i42-quest-xp");
    }
    if (!recommended && infoValue) {
      card.style.setProperty("--i42-quest-info", infoValue, "important");
      record.props.push("--i42-quest-info");
    }

    card.classList.add("i42-quest");
    if (accept) {
      accept.classList.add("i42-accept");
      accept.classList.remove("i42-register");
    }
    if (details) {
      details.classList.add("i42-details");
    }
    if (title) {
      title.classList.add("i42-quest-title");
    }
    if (acceptLink) {
      acceptLink.classList.add("i42-accept-link");
    }

    if (recommended) {
      syncRecommendedCard(card, record, xpDigits, chips, cardKind);
    } else {
      clearRecommendedCard(record);
    }

    record.xp = xpValue;
    record.info = infoValue;
    record.accept = accept;
    record.fallback = fallbackAccept;
    record.details = details;
    record.title = title;
    record.acceptLink = acceptLink;
    record.hidden = hidden;
    record.injected = injected || record.injected;
    record.recommended = recommended;
    record.recKey = recKey;
  }

  function cleanupEnhancements() {
    for (var i = 0; i < enhancedCards.length; i++) {
      var record = enhancedCards[i];
      clearRecommendedCard(record);
      for (var j = 0; j < record.props.length; j++) {
        record.card.style.removeProperty(record.props[j]);
      }
      record.card.classList.remove("i42-quest");
      if (record.accept) {
        record.accept.classList.remove("i42-accept", "i42-register");
      }
      if (record.fallback && record.fallback.parentNode) {
        record.fallback.parentNode.removeChild(record.fallback);
      }
      if (record.details) {
        record.details.classList.remove("i42-details");
      }
      if (record.title) {
        record.title.classList.remove("i42-quest-title");
      }
      if (record.acceptLink) {
        record.acceptLink.classList.remove("i42-accept-link");
      }
      if (record.hidden) {
        for (var k = 0; k < record.hidden.length; k++) {
          record.hidden[k].classList.remove("i42-native-meta");
        }
      }
      if (record.injected && record.injected.parentNode) {
        record.injected.parentNode.removeChild(record.injected);
      }
      delete record.card.__i42Record;
    }
    enhancedCards = [];

    var dock = document.getElementById(DOCK_ID);
    if (dock && dock.parentNode) {
      dock.parentNode.removeChild(dock);
    }
    dockSignature = "";
  }

  /* Remove a dock left behind by an older version of the extension. */
  function removeBottomDock() {
    var dock = document.getElementById(DOCK_ID);
    if (dock && dock.parentNode) {
      dock.parentNode.removeChild(dock);
    }
    dockSignature = "";
  }

  function closestMatch(node, selector) {
    var current = node && node.parentElement;
    while (current && current !== document.documentElement) {
      if (current.matches && current.matches(selector)) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }

  function closestMatchOrSelf(node, selector) {
    if (!node) {
      return null;
    }
    if (node.matches && node.matches(selector)) {
      return node;
    }
    return closestMatch(node, selector);
  }

  function projectLinkCount(node) {
    if (!node) {
      return 0;
    }
    var count =
      node.matches &&
      node.matches(PROJECT_LINK_SELECTOR) &&
      !isInjectedAction(node)
        ? 1
        : 0;
    if (node.querySelectorAll) {
      var links = node.querySelectorAll(PROJECT_LINK_SELECTOR);
      for (var i = 0; i < links.length; i++) {
        if (!isInjectedAction(links[i])) {
          count++;
        }
      }
    }
    return count;
  }

  /* Our own generated actions must never be mistaken for project rows. */
  function isInjectedAction(node) {
    return !!(
      node &&
      node.classList &&
      (node.classList.contains("i42-injected") ||
        node.classList.contains("i42-accept-fallback") ||
        node.classList.contains("i42-rec-ui"))
    );
  }

  /* Outermost ancestor that still contains exactly one project link. */
  function singleProjectHost(control) {
    var current = control;
    var best = null;
    while (current && current !== document.documentElement) {
      var count = projectLinkCount(current);
      if (count > 1) {
        break;
      }
      if (count === 1) {
        best = current;
      }
      current = current.parentElement;
    }
    return best;
  }

  /* Exclude navigation and the extension's own project links. */
  function inNavigation(node) {
    var current = node;
    while (current && current !== document.documentElement) {
      if (
        current.tagName === "NAV" ||
        current.getAttribute("role") === "navigation" ||
        current.getAttribute("role") === "tablist" ||
        current.classList.contains("nav-tabs") ||
        current.classList.contains("i42-finder") ||
        /(?:^|\s)(?:nav|sidebar|menu)(?:\s|$)/i.test(
          String(current.className || "")
        )
      ) {
        return true;
      }
      current = current.parentElement;
    }
    return false;
  }

  /*
   * Discover individual project hosts. A real project link or register control
   * is the anchor; its nearest row/card ancestor becomes the game card. When a
   * wrapper and its rows both match, the deepest row wins — a page-level
   * container must never become one giant card.
   */
  function collectCards() {
    var cards = [];

    function add(host) {
      if (host && !inNavigation(host) && cards.indexOf(host) === -1) {
        cards.push(host);
      }
    }

    var controls = queryAllDeep(CONTROLS_SELECTOR);
    for (var i = 0; i < controls.length; i++) {
      var control = controls[i];
      if (isInjectedAction(control) || inNavigation(control)) {
        continue;
      }
      var label = cleanText(control);
      var href =
        control.getAttribute("href") ||
        control.getAttribute("data-subject") ||
        control.getAttribute("data-href") ||
        control.getAttribute("data-url") ||
        "";
      var relevant =
        (label && REGISTER_RE.test(label)) ||
        /\/projects\/|projects_users|subject|sujet|fiche|description/i.test(href);
      if (!relevant) {
        continue;
      }
      var host = closestMatchOrSelf(control, PROJECT_HOST_SELECTOR);
      /* A class-based ancestor can be the whole page. Prefer the smallest
         ancestor that holds only this one project link. */
      if (host && projectLinkCount(host) > 1) {
        host = singleProjectHost(control) || host;
      }
      if (
        !host &&
        (control.tagName === "A" ||
          control.hasAttribute("data-subject") ||
          control.hasAttribute("data-href") ||
          control.hasAttribute("data-url"))
      ) {
        host = control;
      }
      add(host);
    }

    /* Rows with project text but no matching control (e.g. a legacy tile). */
    var direct = queryAllDeep(CARD_SELECTOR);
    for (var j = 0; j < direct.length; j++) {
      var row = direct[j];
      if (isInjectedAction(row)) {
        continue;
      }
      var text = cleanText(row);
      var hasProjectLink = projectLinkCount(row) > 0;
      if (
        hasProjectLink ||
        REGISTER_RE.test(text) ||
        XP_RE.test(text)
      ) {
        add(row);
      }
    }

    /* Home project status cards (Open teams & Some recommended projects). */
    var statusBoxes = queryAllDeep(".project-status-box");
    for (var s = 0; s < statusBoxes.length; s++) {
      var boxHost = closestMatch(statusBoxes[s], "a.simple-link") || closestMatch(statusBoxes[s], "a");
      if (boxHost) {
        add(boxHost);
      }
    }

    /* Drop ancestors that contain another candidate row. */
    return cards.filter(function (card) {
      for (var k = 0; k < cards.length; k++) {
        var other = cards[k];
        if (other !== card && card.contains && card.contains(other)) {
          return false;
        }
      }
      return true;
    });
  }

  var DEBUG_ID = "i42-debug-panel";

  var SAVED_PROJECT_PREFIX = "i42:saved-project:";
  var projectFinder = null;

  function projectPageUrl(href) {
    var resolved = resolveHttpUrl(href);
    if (!resolved) {
      return null;
    }
    var url = new URL(resolved);
    if (
      (url.origin !== location.origin && !/(^|\.)intra\.42\.fr$/i.test(url.hostname)) ||
      url.username || url.password ||
      !/^\/projects\/[^/]+(?:\/projects_users\/[^/]+)?\/?$/.test(url.pathname)
    ) {
      return null;
    }
    url.search = "";
    url.hash = "";
    url.pathname = url.pathname.replace(/\/$/, "");
    return url.href;
  }

  function finderProjects(cards) {
    var projects = new Map();
    cards.forEach(function (card) {
      var record = card.__i42Record;
      var title = (record && record.title) || card.querySelector(".project-header");
      if (!title) {
        return;
      }
      var name = cleanText(title);
      var candidates = [
        title && title.getAttribute("href"),
        card.getAttribute("href"),
        subjectUrl(card, record && record.details)
      ];
      var url = candidates.map(projectPageUrl).find(Boolean);
      if (name && url && !projects.has(url)) {
        projects.set(url, { name: name, url: url });
      }
    });
    return Array.from(projects.values());
  }

  function createProjectFinder() {
    function element(tag, className, text) {
      var node = document.createElement(tag);
      if (className) node.className = className;
      if (text) node.textContent = text;
      if (tag === "button") node.type = "button";
      return node;
    }

    var launcher = element("button", "i42-finder-launch", "Find projects");
    launcher.setAttribute("aria-haspopup", "dialog");
    launcher.setAttribute("aria-keyshortcuts", "Alt+Shift+P");
    launcher.title = "Find projects (Alt+Shift+P)";
    var dialog = element("dialog", "i42-finder");
    dialog.setAttribute("aria-labelledby", "i42-finder-title");
    var header = element("div", "i42-finder-header");
    var title = element("h2", "", "Project Finder");
    title.id = "i42-finder-title";
    var close = element("button", "", "Close");
    header.append(title, close);
    var search = element("input");
    search.type = "search";
    search.placeholder = "Search by project name";
    search.setAttribute("aria-label", "Search by project name");
    search.autofocus = true;
    var savedOnly = element("input");
    savedOnly.type = "checkbox";
    var filter = element("label", "i42-finder-filter");
    filter.append(savedOnly, "Saved only");
    var status = element("p", "i42-finder-status");
    status.setAttribute("role", "status");
    var list = element("ul", "i42-finder-results");
    dialog.append(header, search, filter, status, list);
    document.body.append(launcher, dialog);

    var projects = [];
    var saved = new Map();
    var signature = "";
    var local = storage && storage.local;
    var canSave = false;
    var feedback = "";

    function render(focusUrl) {
      var entries = savedOnly.checked ? saved : new Map(saved);
      if (!savedOnly.checked) {
        projects.forEach(function (project) { entries.set(project.url, project); });
      }
      var query = search.value.trim().toLowerCase();
      var matches = Array.from(entries.values()).filter(function (project) {
        return project.name.toLowerCase().includes(query);
      });
      matches.sort(function (a, b) { return a.name.localeCompare(b.name); });
      var rows = document.createDocumentFragment();
      matches.forEach(function (project) {
        var row = element("li");
        var link = element("a", "", project.name);
        link.href = project.url;
        var isSaved = saved.has(project.url);
        var button = element("button", "", isSaved ? "Saved" : "Save");
        button.setAttribute("aria-label", "Save " + project.name);
        button.setAttribute("aria-pressed", String(isSaved));
        button.disabled = !canSave;
        button.dataset.projectUrl = project.url;
        button.addEventListener("click", function () {
          button.disabled = true;
          var key = SAVED_PROJECT_PREFIX + project.url;
          var done = function () {
            if (api.runtime && api.runtime.lastError) {
              feedback = "Could not update saved projects.";
            } else {
              feedback = "";
              if (isSaved) saved.delete(project.url);
              else saved.set(project.url, project);
            }
            render(project.url);
          };
          try {
            if (isSaved) local.remove(key, done);
            else local.set({ [key]: project.name }, done);
          } catch (err) {
            feedback = "Could not update saved projects.";
            render(project.url);
          }
        });
        row.append(link, button);
        rows.appendChild(row);
      });
      list.replaceChildren(rows);
      var count = matches.length;
      var summary = count
        ? count + (count === 1 ? " project" : " projects")
        : savedOnly.checked && !query ? "No saved projects yet." : "No matching projects.";
      status.textContent = feedback ? feedback + " " + summary : summary;
      if (focusUrl && dialog.open) {
        var target = Array.from(list.querySelectorAll("button")).find(function (button) {
          return button.dataset.projectUrl === focusUrl && !button.disabled;
        });
        (target || search).focus();
      }
    }

    function syncSaved(values) {
      Object.keys(values).forEach(function (key) {
        if (!key.startsWith(SAVED_PROJECT_PREFIX)) return;
        var url = projectPageUrl(key.slice(SAVED_PROJECT_PREFIX.length));
        if (!url) return;
        var name = values[key];
        if (typeof name === "string" && name.trim()) saved.set(url, { name: name, url: url });
        else saved.delete(url);
      });
    }

    function savedChanged(changes, area) {
      if (area !== "local" || !canSave) return;
      var values = {};
      Object.keys(changes).forEach(function (key) {
        if (key.startsWith(SAVED_PROJECT_PREFIX)) values[key] = changes[key].newValue;
      });
      if (Object.keys(values).length) {
        var activeUrl = document.activeElement.dataset.projectUrl;
        syncSaved(values);
        if (dialog.open) render(activeUrl);
      }
    }

    function open() {
      if (dialog.open) return;
      dialog.showModal();
      feedback = local ? "Loading saved projects…" : "Saving is unavailable.";
      canSave = false;
      render();
      if (!local) return;
      try {
        local.get(null, function (values) {
          if (api.runtime && api.runtime.lastError) {
            feedback = "Could not load saved projects.";
          } else {
            saved.clear();
            syncSaved(values);
            canSave = true;
            feedback = "";
          }
          if (dialog.open) render();
        });
      } catch (err) {
        feedback = "Could not load saved projects.";
        render();
      }
    }

    function shortcut(event) {
      if (
        !event.defaultPrevented && !event.repeat && event.altKey && event.shiftKey &&
        !event.ctrlKey && !event.metaKey && event.code === "KeyP" &&
        !(event.target instanceof Element && (
          event.target.isContentEditable ||
          event.target.closest("input, textarea, select, [role='textbox']")
        ))
      ) {
        event.preventDefault();
        open();
      }
    }

    launcher.addEventListener("click", open);
    close.addEventListener("click", function () { dialog.close(); });
    search.addEventListener("input", function () { render(); });
    savedOnly.addEventListener("change", function () { render(); });
    document.addEventListener("keydown", shortcut);
    if (storage && storage.onChanged) storage.onChanged.addListener(savedChanged);

    return {
      update: function (cards) {
        var next = finderProjects(cards);
        var nextSignature = JSON.stringify(next);
        if (nextSignature !== signature) {
          projects = next;
          signature = nextSignature;
          if (dialog.open) render(document.activeElement.dataset.projectUrl);
        }
      },
      remove: function () {
        document.removeEventListener("keydown", shortcut);
        if (storage && storage.onChanged) storage.onChanged.removeListener(savedChanged);
        dialog.close();
        dialog.remove();
        launcher.remove();
      }
    };
  }

  function removeProjectFinder() {
    if (projectFinder) {
      projectFinder.remove();
      projectFinder = null;
    }
  }

  var profileStyles = new Map();
  var focusableMarks = new Set();
  var profilePaceSize = null;
  var profileSeatLink = null;
  var clusterSeatTarget = null;
  var SEAT_BADGE = ".absolute.px-2.py-1.border.rounded-full.border-neutral-600.bg-ft-gray.top-2.right-4";
  var SEAT_HOST = /^[a-z0-9][a-z0-9.-]{0,62}$/i;
  var CLUSTER_MAP_URL = "https://meta.intra.42.fr/clusters";

  function updateProfileSeatLink(badge) {
    var seat = badge && cleanText(badge);
    var valid = seat && SEAT_HOST.test(seat) && !/^(?:unavailable|available|offline|unknown|none|wifi)$/i.test(seat) &&
      !badge.closest("a, button, [role='button']") && !badge.querySelector("a:not(.i42-profile-seat-link), button, [role='button']");
    if (profileSeatLink && (!valid || profileSeatLink.parentElement !== badge)) {
      profileSeatLink.remove();
      profileSeatLink = null;
    }
    if (!valid) return;

    if (!profileSeatLink) {
      profileSeatLink = document.createElement("a");
      profileSeatLink.className = "i42-profile-seat-link";
      profileSeatLink.target = "_blank";
      profileSeatLink.rel = "noopener";
      badge.appendChild(profileSeatLink);
    }
    var url = CLUSTER_MAP_URL + "#i42-seat=" + encodeURIComponent(seat.toLowerCase());
    if (profileSeatLink.href !== url) {
      profileSeatLink.href = url;
      profileSeatLink.setAttribute("aria-label", "Show workstation " + seat + " on the cluster map");
      profileSeatLink.title = "Show " + seat + " on the cluster map";
    }
  }

  function updateClusterSeatTarget() {
    var active = state.enabled && location.hostname === "meta.intra.42.fr" && /^\/clusters\/?$/.test(location.pathname);
    var match = active && /^#i42-seat=([a-z0-9.-]+)$/i.exec(location.hash);
    var host = match && match[1];
    var map = host && SEAT_HOST.test(host) && document.getElementById("cluster-map");
    var seat = map ? document.getElementById(host) || document.getElementById(host.replace(/\./g, "")) : null;
    if (seat && !map.contains(seat)) seat = null;
    if (seat === clusterSeatTarget) return;
    if (clusterSeatTarget) clusterSeatTarget.classList.remove("i42-cluster-seat-target");
    clusterSeatTarget = seat || null;
    if (!seat) return;

    var pane = seat.closest(".tab-pane");
    if (pane && !pane.classList.contains("active")) {
      var tabs = Array.from(map.querySelectorAll(".nav-pills a, [role='tab'], [data-toggle='tab'], [data-bs-toggle='tab']"));
      var tab = pane.id && tabs.find(function (node) {
        return node.getAttribute("href") === "#" + pane.id ||
          node.getAttribute("data-target") === "#" + pane.id ||
          node.getAttribute("data-bs-target") === "#" + pane.id ||
          node.getAttribute("aria-controls") === pane.id;
      });
      if (!tab && pane.parentElement) {
        tab = tabs[Array.from(pane.parentElement.children).indexOf(pane)];
      }
      if (tab) tab.click();
    }
    seat.classList.add("i42-cluster-seat-target");
    window.requestAnimationFrame(function () {
      if (clusterSeatTarget === seat && seat.isConnected) {
        seat.scrollIntoView({ block: "center", inline: "center" });
      }
    });
  }

  function syncProfilePaceHeight(card, pace) {
    if (profilePaceSize && profilePaceSize.card === card && profilePaceSize.pace === pace) return;
    if (profilePaceSize) {
      if (profilePaceSize.observer) profilePaceSize.observer.disconnect();
      profilePaceSize.card.style.removeProperty("--i42-profile-pace-height");
      profilePaceSize = null;
    }
    if (!card || !pace) return;

    function measure() {
      var height = pace.getBoundingClientRect().height;
      card.style.setProperty("--i42-profile-pace-height", height + "px");
    }

    measure();
    var observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (observer) observer.observe(pace, { box: "border-box" });
    profilePaceSize = { card: card, pace: pace, observer: observer };
  }

  var PROFILE_MODULES = [
    { type: "logtime", title: /^log[\s-]*time$/i },
    { type: "agenda", title: /^(agenda|events|upcoming events|événements(?: à venir)?)$/i },
    { type: "evaluations", title: /^(?:(?:last|pending|upcoming) )?(evaluations|évaluations)$/i },
    { type: "projects", title: /^(?:(?:my|last) )?(projects|projets)$/i },
    { type: "marks", title: /^(marks|notes)$/i },
    { type: "achievements", title: /^(?:last )?(achievements|succès)$/i }
  ];

  function styleProfileMarks(module, heading, style) {
    var rows = new Set();
    module.querySelectorAll('a[href*="/projects/"], a[href*="projects_users"]').forEach(function (link) {
      var row = link.closest(".hover\\:bg-gray-300, .project-row, [data-mark], li, tr") ||
        link.closest(".flex.justify-between");
      if (row && module.contains(row) && row !== module) rows.add(row);
    });
    if (!rows.size) return null;

    var list = Array.from(rows)[0].parentElement;
    while (list && list !== module && Array.from(rows).some(function (row) { return !list.contains(row); })) {
      list = list.parentElement;
    }
    if (!list || list === module || list.contains(heading) || list.querySelector("[role='tablist']")) return null;

    style(list, "i42-profile-marks-scroll");
    rows.forEach(function (row) {
      style(row, "i42-profile-mark-row");
      for (var entry = row; entry && entry !== list; entry = entry.parentElement) {
        style(entry, "i42-profile-mark-entry");
      }
      var status = row.querySelector("svg.lucide-check, svg.lucide-x, svg.lucide-check-icon, svg.lucide-x-icon, .text-green-500, .text-red-500");
      var result = status && Array.from(row.children).find(function (child) {
        return child.contains(status) && !child.querySelector("a[href]");
      });
      style(result, "i42-profile-mark-result");
      var date = Array.from(row.querySelectorAll("time, span, p")).find(function (node) {
        return node.tagName === "TIME" || /\bago$|^il y a\b/i.test(cleanText(node));
      });
      style(date, "i42-profile-mark-date");
    });
    return list;
  }

  function updateProfileStyles() {
    var styles = new Map();
    var marksLists = new Set();
    var sizeCard = null;
    var sizePace = null;
    var seatBadge = null;
    function style(node, className) {
      if (!node) return;
      if (!styles.has(node)) styles.set(node, new Set());
      styles.get(node).add(className);
      if (!node.classList.contains(className)) node.classList.add(className);
    }

    if (state.enabled && location.hostname === "profile-v3.intra.42.fr" &&
        (location.pathname === "/" || /^\/users\/[^/]+\/?$/.test(location.pathname))) {
      var cover = document.querySelector(".w-full.xl\\:h-72.bg-center.bg-cover.bg-ft-black");
      var banner = document.querySelector(".border-neutral-600.bg-ft-gray\\/50");
      var avatar = document.querySelector(".rounded-full.w-52.h-52");
      var loginSelector = ".flex.flex-col.justify-center.gap-4 > p.text-sm, h2.text-2xl + p.text-sm";
      var login = document.querySelector(loginSelector);
      var rowSelector = ".flex.flex-col.lg\\:flex-row";
      var row = (avatar && avatar.closest(rowSelector)) || (login && login.closest(rowSelector));
      var card = (row && row.parentElement) ||
        (avatar && avatar.closest("section, article, [data-profile-card]"));
      if (card && (!login || !card.contains(login))) {
        login = card.querySelector(loginSelector) || card.querySelector("p.text-sm");
      }
      var identity = login && login.parentElement;
      var scope = card || cover || (avatar && avatar.parentElement) || identity;
      var level = scope && scope.querySelector("h1.text-4xl");

      style(cover, "i42-profile-cover");
      style(banner, "i42-profile-banner");
      style(avatar, "i42-profile-avatar");
      style(card, "i42-profile-card");
      style(row || identity, "i42-profile-identity");
      style(login, "i42-profile-login");
      style(identity && identity.querySelector("h1, h2, h3"), "i42-profile-name");
      style(level, "i42-profile-level");
      seatBadge = card && card.querySelector(SEAT_BADGE);
      if (seatBadge && !seatBadge.closest("a, button, [role='button']")) style(seatBadge, "i42-profile-seat");
      if (level && card && (!row || !row.contains(level))) {
        style(Array.from(card.children).find(function (child) {
          return child.contains(level);
        }), "i42-profile-native-progress");
      }

      if (row) {
        var portraitColumn = Array.from(row.children).find(function (child) { return avatar && child.contains(avatar); });
        var detailsColumn = Array.from(row.children).find(function (child) { return identity && child.contains(identity); });
        var progressColumn = Array.from(row.children).find(function (child) { return level && child.contains(level); });
        if (portraitColumn && detailsColumn && portraitColumn !== detailsColumn &&
            ((row.children.length === 2 && !progressColumn) ||
              (row.children.length === 3 && progressColumn && progressColumn !== portraitColumn && progressColumn !== detailsColumn))) {
          style(row, "i42-profile-hero-grid");
          style(portraitColumn, "i42-profile-portrait-column");
          style(detailsColumn, "i42-profile-details-column");
          style(progressColumn, "i42-profile-progress-column");
        }
      }

      var stats = scope && scope.querySelector(".border-t-neutral-600");
      if (!stats) {
        stats = Array.from(document.querySelectorAll(".border-t-neutral-600")).find(function (node) {
          return Array.from(node.querySelectorAll("b, strong, span")).some(function (label) {
            return /^(wallet|rank|score|ev\.?\s*p\.?|evaluation points|cursus|level|campus)$/i.test(cleanText(label));
          });
        });
      }
      if (stats) {
        style(stats, "i42-profile-stats");
        if (stats.children.length === 4) style(stats, "i42-profile-stats-four");
        Array.from(stats.children).forEach(function (item) {
          var text = Array.from(item.querySelectorAll("b, strong, span")).filter(function (node) {
            return !node.querySelector("b, strong, span") && cleanText(node);
          });
          if (text.length >= 2) {
            style(item, "i42-profile-stat");
            style(text[0], "i42-profile-stat-label");
            style(text[text.length - 1], "i42-profile-stat-value");
          }
        });
      }

      var panelSelector = ":is(.border, .border-neutral-600):is(.rounded, .rounded-lg, .rounded-xl, .rounded-2xl)";
      var headerScope = cover || (card && card.parentElement);
      if (headerScope) {
        var pace = Array.from(headerScope.querySelectorAll("span, p, b, strong, div")).find(function (node) {
          return /^(pace|elapsed time|milestone deadline)$/i.test(cleanText(node));
        });
        var pacePanel = pace && pace.closest(panelSelector);
        if (pacePanel && headerScope.contains(pacePanel) && !(card && (card.contains(pacePanel) || pacePanel.contains(card)))) {
          style(pacePanel, "i42-profile-cover-panel");
          if (card) {
            style(card, "i42-profile-match-pace");
            sizeCard = card;
            sizePace = pacePanel;
          }
        }
        var contactFields = [
          ["email", 'a[href^="mailto:"], svg.lucide-mail'],
          ["campus", "svg.lucide-map-pin, svg.lucide-map-pinned, [data-profile-campus]"],
          ["black-hole", "svg.lucide-ghost"],
          ["date", "time[datetime]"]
        ];
        var email = headerScope.querySelector(contactFields[0][1]);
        var contactPanel = email && email.closest(panelSelector);
        while (contactPanel && contactPanel !== headerScope &&
               !contactPanel.querySelector("svg.lucide-map-pin, svg.lucide-map-pinned, svg.lucide-ghost, time[datetime], [data-profile-campus]")) {
          var outer = contactPanel.parentElement && contactPanel.parentElement.closest(panelSelector);
          if (!outer || !headerScope.contains(outer)) break;
          contactPanel = outer;
        }
        if (contactPanel && headerScope.contains(contactPanel) && !(card && (card.contains(contactPanel) || contactPanel.contains(card)))) {
          style(contactPanel, "i42-profile-contact");
          var contactRows = new Set();
          contactFields.forEach(function (field) {
            var marker = contactPanel.querySelector(field[1]);
            if (!marker) return;
            var line = marker.closest(".flex.items-center, li, [data-profile-field]");
            if (!line || line === contactPanel || !contactPanel.contains(line)) {
              line = marker.parentElement;
              while (line && line !== contactPanel && !cleanText(line)) line = line.parentElement;
            }
            if (line && line !== contactPanel && contactPanel.contains(line) && !contactRows.has(line)) {
              contactRows.add(line);
              style(line, "i42-profile-contact-row");
              style(line, "i42-profile-contact-" + field[0]);
            }
          });
          if (contactRows.size > 1) {
            var contactBody = Array.from(contactRows)[0].parentElement;
            if (contactBody !== contactPanel && Array.from(contactRows).every(function (line) {
              return line.parentElement === contactBody;
            })) {
              style(contactBody, "i42-profile-contact-body");
            }
          }
        }
      }

      var modules = ".md\\:h-96, .i42-logtime-month, section, article";
      var moduleParents = new Map();
      document.querySelectorAll(modules).forEach(function (module) {
        if (card && (card.contains(module) || module.contains(card))) return;
        var headings = [
          ...module.querySelectorAll("[class~='uppercase'], h1, h2, h3, h4, [role='heading']"),
          ...module.querySelectorAll("b, strong, p, span, div")
        ];
        for (var index = 0; index < headings.length; index++) {
          var heading = headings[index];
          if (heading.closest(modules) !== module) continue;
          if (heading.closest("button, a, nav, [role='tab'], [role='tablist']")) continue;
          var label = cleanText(heading);
          if (label.length > 30) continue;
          var match = PROFILE_MODULES.find(function (entry) { return entry.title.test(label); });
          if (!match) continue;
          style(module, "i42-profile-dashboard-card");
          style(module, "i42-profile-module-" + match.type);
          style(heading, "i42-profile-dashboard-title");
          var header = heading.parentElement;
          while (header && header !== module) {
            if (!header.matches("a, button") && header.querySelector("a[href], button") &&
                !header.querySelector("ul, ol, table, time, .relative.clear-both.m-1")) {
              style(header, "i42-profile-module-header");
              Array.from(header.children).forEach(function (child) {
                if (!child.contains(heading) && !child.matches("a, button") && child.querySelector("a[href], button")) {
                  style(child, "i42-profile-module-actions");
                }
              });
              break;
            }
            header = header.parentElement;
          }
          if (match.type === "projects") {
            var projectMenu = Array.from(module.querySelectorAll("a[href], button")).filter(function (control) {
              return /^(evaluation logs|feedback logs|quests|journaux d[’']évaluation|journaux de feedback|quêtes)$/i.test(cleanText(control));
            });
            var menuGroup = projectMenu.length && projectMenu[0].parentElement;
            if (projectMenu.length > 1 && !menuGroup.contains(heading) &&
                projectMenu.every(function (control) { return control.parentElement === menuGroup; })) {
              style(menuGroup, "i42-profile-project-menu");
            }
            projectMenu.forEach(function (control) {
              style(control, "i42-profile-project-action");
              if (/^(quests|quêtes)$/i.test(cleanText(control))) {
                style(control, "i42-profile-project-quests");
              }
            });
            module.querySelectorAll("a[href]").forEach(function (link) {
              if (projectMenu.indexOf(link) === -1 &&
                  !(header && header !== module && header.contains(link)) && !link.closest("[role='dialog']")) {
                var row = link.closest(".hover\\:bg-gray-300, .project-row, li");
                style(row && module.contains(row) ? row : link, "i42-profile-project-entry");
              }
            });
          }
          if (match.type === "marks") {
            var marks = styleProfileMarks(module, heading, style);
            if (marks) marksLists.add(marks);
          }
          var parent = module.parentElement;
          if (parent && parent !== document.body) {
            moduleParents.set(parent, (moduleParents.get(parent) || 0) + 1);
          }
          break;
        }
      });
      moduleParents.forEach(function (count, parent) {
        if (count >= 3 && (parent.classList.contains("grid") || parent.classList.contains("dash-main"))) {
          style(parent, "i42-profile-dashboard-grid");
        }
      });
    }
    profileStyles.forEach(function (classes, node) {
      var current = styles.get(node);
      classes.forEach(function (className) {
        if (!current || !current.has(className)) node.classList.remove(className);
      });
    });
    profileStyles = styles;
    focusableMarks.forEach(function (list) {
      if (!marksLists.has(list)) {
        if (list.getAttribute("tabindex") === "0") list.removeAttribute("tabindex");
        focusableMarks.delete(list);
      }
    });
    marksLists.forEach(function (list) {
      if (!list.hasAttribute("tabindex")) {
        list.tabIndex = 0;
        focusableMarks.add(list);
      }
    });
    syncProfilePaceHeight(sizeCard, sizePace);
    updateProfileSeatLink(seatBadge);
  }

  var CALENDAR_ROOT = ".fc, .rbc-calendar, #calendar, #logtime-calendar, .logtime-calendar, [data-logtime-calendar]";
  var CALENDAR_DAY = ".fc-daygrid-day[data-date], .fc-day[data-date], [data-logtime-day][data-date]";
  var CALENDAR_ITEM = ".fc-event, .fc-list-event, .fc-list-item, .rbc-event, [data-event-start], [data-duration-minutes][data-date]";
  var calendarViews = new Map();
  var profileLogtime = null;
  var profileCalendarData = null;
  var logtimeRequests = new Map();

  function parseLogtimeStats(raw) {
    var stats = raw && (raw.locations_stats || (raw.data && raw.data.locations_stats) || raw);
    var days = new Map();
    if (!stats || typeof stats !== "object") return days;
    Object.keys(stats).forEach(function (day) {
      var value = stats[day];
      var clock = typeof value === "string" && /^(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(value);
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && clock) {
        days.set(day, Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]));
      }
    });
    return days;
  }

  function logtimeResource(entries) {
    var viewedUser = location.pathname.match(/^\/users\/([^/]+)/);
    for (var index = entries.length - 1; index >= 0; index--) {
      var url = new URL(entries[index].name);
      var requestedUser = url.pathname.match(/\/users\/([^/]+)\/locations_stats(?:\.json)?\/?$/);
      if (url.origin === location.origin && /\/locations_stats(?:\.json)?\/?$/.test(url.pathname) &&
          (!viewedUser || !requestedUser || requestedUser[1] === viewedUser[1])) {
        return url.href;
      }
    }
    return null;
  }

  function requestProfileLogtime(url) {
    if (logtimeRequests.has(url)) return logtimeRequests.get(url);
    logtimeRequests.set(url, null);
    fetch(url, { credentials: "same-origin", redirect: "error" })
      .then(function (response) { return response.ok ? response.json() : null; })
      .then(function (raw) {
        logtimeRequests.set(url, parseLogtimeStats(raw));
        scheduleEnhance();
      })
      .catch(function () { logtimeRequests.set(url, new Map()); });
    return null;
  }

  function profileLogtimeAnchor() {
    var native = document.querySelector("#user-locations[data-location-graph]");
    if (native) return native;
    if (location.hostname !== "profile-v3.intra.42.fr") return null;
    var headings = document.querySelectorAll(
      "main :is(h1, h2, h3, h4, h5, [role='heading']), .md\\:h-96 :is(span, div, p)"
    );
    for (var index = 0; index < headings.length; index++) {
      var heading = headings[index];
      if (heading.closest(".i42-logtime-month") || !/^log[\s-]*time$/i.test(cleanText(heading))) continue;
      var card = heading.closest('.md\\:h-96, section, article, .card') || heading.parentElement;
      if (card && !card.querySelector(".fc, .rbc-calendar")) return card;
    }
    return Array.from(document.querySelectorAll(".bg-white.md\\:h-96")).find(function (card) {
      return /\blogtime\b/i.test(cleanText(card)) && !card.querySelector(".fc, .rbc-calendar");
    }) || null;
  }

  function clearProfileLogtime() {
    if (profileLogtime) {
      profileLogtime.anchor.classList.remove("i42-logtime-replaced");
      profileLogtime.panel.remove();
    }
    profileLogtime = null;
  }

  function renderProfileMonth(view) {
    var month = view.months[view.monthIndex];
    var y = Number(month.slice(0, 4));
    var m = Number(month.slice(5)) - 1;
    view.monthLabel.textContent = new Date(y, m, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
    view.previous.disabled = view.monthIndex === 0;
    view.next.disabled = view.monthIndex === view.months.length - 1;
    var offset = (new Date(y, m, 1).getDay() + 6) % 7;
    var length = new Date(y, m + 1, 0).getDate();
    var today = calendarDayKey(new Date());
    var total = 0;
    var monthEvents = view.events.filter(function (event) {
      return event.day.startsWith(month + "-");
    });
    var cells = document.createDocumentFragment();
    for (var space = 0; space < offset; space++) {
      cells.appendChild(document.createElement("span"));
    }
    for (var day = 1; day <= length; day++) {
      var key = month + "-" + String(day).padStart(2, "0");
      var date = document.createElement("time");
      date.dateTime = key;
      if (key === today) date.setAttribute("aria-current", "date");
      date.textContent = String(day);
      if (view.days.has(key)) {
        var seconds = view.days.get(key);
        total += seconds;
        var label = document.createElement("strong");
        label.textContent = Math.floor(seconds / 3600) + "h " + String(Math.floor(seconds / 60) % 60).padStart(2, "0") + "m";
        date.appendChild(label);
        if (seconds > 0) date.className = "i42-logtime-active";
      }
      var dayEvents = monthEvents.filter(function (event) { return event.day === key; });
      if (dayEvents.length) {
        date.classList.add("i42-logtime-event-day");
        var badge = document.createElement("small");
        badge.textContent = dayEvents.length === 1 ? "1 event" : dayEvents.length + " events";
        badge.title = dayEvents.map(function (event) { return event.name; }).join("\n");
        date.appendChild(badge);
      }
      cells.appendChild(date);
    }
    view.grid.replaceChildren(cells);
    view.total.textContent = Math.floor(total / 3600) + "h " + String(Math.floor(total / 60) % 60).padStart(2, "0") + "m logged";
    view.agenda.hidden = monthEvents.length === 0;
    var eventList = document.createDocumentFragment();
    monthEvents.forEach(function (event) {
      var row = document.createElement("li");
      row.textContent = event.start.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + " · " + event.name;
      eventList.appendChild(row);
    });
    view.agenda.lastElementChild.replaceChildren(eventList);
  }

  function updateProfileLogtime() {
    var anchor = profileLogtimeAnchor();
    if (!anchor || anchor.querySelector(".fc, .rbc-calendar")) {
      clearProfileLogtime();
      return 0;
    }
    if (profileLogtime && profileLogtime.anchor !== anchor) clearProfileLogtime();
    var inline = anchor.getAttribute("data-location-graph");
    var captured = profileCalendarData && profileCalendarData.path === location.pathname ? profileCalendarData : null;
    var url = inline === null && !(captured && captured.days.size) && logtimeResource(performance.getEntriesByType("resource"));
    var source = inline === null ? (captured || url) : inline;
    if (!source) return 0;
    if (profileLogtime && profileLogtime.source === source && profileLogtime.panel.isConnected) return 1;
    var days;
    if (inline === null) {
      if (!url && !(captured && captured.days.size)) return 0;
      days = captured && captured.days.size ? captured.days : requestProfileLogtime(url);
    } else {
      try { days = parseLogtimeStats(JSON.parse(inline)); } catch (err) { days = null; }
    }
    if (!days || !days.size) {
      clearProfileLogtime();
      return 0;
    }
    var selectedMonth = profileLogtime && profileLogtime.months[profileLogtime.monthIndex];
    clearProfileLogtime();
    var panel = document.createElement("section");
    panel.className = "i42-logtime-month";
    panel.setAttribute("aria-label", "Logtime calendar");
    var title = document.createElement("h2");
    title.textContent = "Logtime";
    var header = document.createElement("div");
    header.className = "i42-logtime-header";
    var events = captured ? captured.events : [];
    var dates = Array.from(days.keys()).concat(events.map(function (event) { return event.day; }));
    var months = Array.from(new Set(dates.map(function (day) { return day.slice(0, 7); }))).sort();
    var currentMonth = calendarDayKey(new Date()).slice(0, 7);
    var monthIndex = [selectedMonth, currentMonth, months[months.length - 1]].map(function (value) {
      return months.indexOf(value);
    }).find(function (index) { return index !== -1; });
    var navigation = document.createElement("div");
    navigation.className = "i42-logtime-navigation";
    var previous = document.createElement("button");
    previous.type = "button";
    previous.setAttribute("aria-label", "Previous month");
    previous.textContent = "‹";
    var monthLabel = document.createElement("span");
    monthLabel.setAttribute("aria-live", "polite");
    var next = document.createElement("button");
    next.type = "button";
    next.setAttribute("aria-label", "Next month");
    next.textContent = "›";
    navigation.append(previous, monthLabel, next);
    var total = document.createElement("strong");
    total.setAttribute("aria-live", "polite");
    header.append(navigation, total);
    var weekdays = document.createElement("div");
    weekdays.className = "i42-logtime-grid i42-logtime-weekdays";
    for (var weekday = 0; weekday < 7; weekday++) {
      var name = document.createElement("span");
      name.textContent = new Date(2024, 0, 1 + weekday).toLocaleDateString(undefined, { weekday: "short" });
      weekdays.appendChild(name);
    }
    var grid = document.createElement("div");
    grid.className = "i42-logtime-grid";
    var agenda = document.createElement("details");
    agenda.className = "i42-calendar-agenda";
    var agendaTitle = document.createElement("summary");
    agendaTitle.textContent = "Upcoming events this month";
    agenda.append(agendaTitle, document.createElement("ul"));
    panel.append(title, header, weekdays, grid, agenda);
    anchor.after(panel);
    var view = {
      anchor: anchor, source: source, panel: panel, months: months, monthIndex: monthIndex,
      previous: previous, next: next, monthLabel: monthLabel, total: total,
      grid: grid, days: days, agenda: agenda, events: events
    };
    profileLogtime = view;
    previous.addEventListener("click", function () {
      view.monthIndex--;
      renderProfileMonth(view);
    });
    next.addEventListener("click", function () {
      view.monthIndex++;
      renderProfileMonth(view);
    });
    renderProfileMonth(view);
    anchor.classList.add("i42-logtime-replaced");
    return 1;
  }

  function receiveProfileCalendar(event) {
    if (typeof event.detail !== "string") return;
    try {
      var raw = JSON.parse(event.detail);
      var now = new Date();
      var events = (Array.isArray(raw.events) ? raw.events : []).slice(0, 300).map(function (item) {
        var start = item && typeof item.name === "string" && calendarDate(item.date);
        if (!start || (start.allDay ? calendarDayKey(start.date) < calendarDayKey(now) : start.date < now)) return null;
        return { name: item.name, day: calendarDayKey(start.date), start: start.date };
      }).filter(Boolean).sort(function (a, b) { return a.start - b.start; });
      profileCalendarData = { path: location.pathname, days: parseLogtimeStats(raw.logtime), events: events };
      scheduleEnhance();
    } catch (err) {
      /* A malformed payload should leave the native widget alone. */
    }
  }

  function calendarDate(value) {
    if (!value || !/^\d{4}-\d{2}-\d{2}(?:[T ].*)?$/.test(value)) return null;
    var day = value.length === 10;
    var date = new Date(day ? value + "T00:00:00" : value.replace(" ", "T"));
    return Number.isFinite(date.getTime()) ? { date: date, allDay: day } : null;
  }

  function calendarDayKey(date) {
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0")
    ].join("-");
  }

  function calendarDuration(node, title) {
    var minutes = node.getAttribute("data-duration-minutes");
    if (minutes !== null && /^\d+$/.test(minutes)) return Number(minutes);
    var duration = node.getAttribute("data-duration") || title;
    var units = duration.match(/^(?:(\d+)\s*h(?:ours?|eures?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?$/i);
    if (units && (units[1] || units[2])) return Number(units[1] || 0) * 60 + Number(units[2] || 0);
    var clock = duration.match(/^(\d+):([0-5]\d)(?::[0-5]\d)?$/);
    if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
    var start = calendarDate(node.getAttribute("data-start"));
    var end = calendarDate(node.getAttribute("data-end"));
    if (start && end && !start.allDay && !end.allDay && end.date > start.date) {
      return Math.round((end.date - start.date) / 60000);
    }
    return null;
  }

  function isLogtimeCalendar(root) {
    var widget = root.closest("#logtime, #logtime-calendar, .logtime-calendar, [data-logtime], [data-logtime-calendar]");
    if (widget || /\/(?:logtime|locations)(?:\/|$)/i.test(location.pathname)) return true;
    var section = root.closest("section, article, .card, .panel, .container-item");
    var heading = section && section.querySelector("h1, h2, h3, h4");
    return Boolean(heading && /^(log[\s-]*time|temps de connexion)$/i.test(cleanText(heading)));
  }

  function calendarStart(item, days) {
    var time = item.querySelector("time[datetime]");
    var explicit = item.getAttribute("data-event-start") || item.getAttribute("data-start") ||
      item.getAttribute("data-start-date") || item.getAttribute("data-date") || (time && time.dateTime);
    if (explicit) return calendarDate(explicit);
    var day = item.closest("[data-date]");
    if (!day) {
      var row = item.closest("tr");
      for (var previous = row && row.previousElementSibling; previous; previous = previous.previousElementSibling) {
        if (previous.matches(".fc-list-day[data-date], .fc-list-heading[data-date]")) {
          day = previous;
          break;
        }
      }
    }
    if (!day && days.length) {
      // Older month views render event rows over a separate layer of day cells.
      var eventBox = item.getBoundingClientRect();
      if (eventBox.width && eventBox.height) {
        var x = eventBox.left + 2;
        var y = eventBox.top + 2;
        var match = days.find(function (cell) {
          var box = cell.getBoundingClientRect();
          return x >= box.left && x < box.right && y >= box.top && y < box.bottom;
        });
        day = match;
      }
    }
    return day ? calendarDate(day.getAttribute("data-date")) : null;
  }

  function drawCalendarDurations(root, days, totals) {
    var liveBadges = new Set();
    days.forEach(function (day) {
      var key = day.getAttribute("data-date");
      var value = totals.get(key);
      if (!Number.isFinite(value)) {
        day.removeAttribute("data-i42-calendar-logged");
        return;
      }
      day.setAttribute("data-i42-calendar-logged", "");
      var top = day.querySelector(".fc-daygrid-day-top") ||
        (/^\d{4}-\d{2}-\d{2}$/.test(key) && root.querySelector('.fc-day-top[data-date="' + key + '"]')) || day;
      var badge = top.querySelector(".i42-calendar-duration");
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "i42-calendar-duration";
        top.appendChild(badge);
      }
      var label = Math.floor(value / 60) + "h " + String(value % 60).padStart(2, "0") + "m";
      if (badge.textContent !== label) badge.textContent = label;
      badge.setAttribute("aria-label", label + " logged");
      liveBadges.add(badge);
    });
    root.querySelectorAll(".i42-calendar-duration").forEach(function (badge) {
      if (!liveBadges.has(badge)) badge.remove();
    });
  }

  function drawCalendarAgenda(root, view, events) {
    if (!view.agenda || !root.contains(view.agenda)) {
      var agenda = document.createElement("details");
      agenda.className = "i42-calendar-agenda";
      agenda.append(document.createElement("summary"), document.createElement("ul"));
      var toolbar = root.querySelector(".fc-header-toolbar, .fc-toolbar, .rbc-toolbar");
      if (toolbar) toolbar.after(agenda);
      else root.prepend(agenda);
      view.agenda = agenda;
      view.events = null;
    }
    if (view.events && view.events.length === events.length && events.every(function (event, index) {
      return event.key === view.events[index].key && event.item === view.events[index].item;
    })) return;

    view.events = events;
    view.agenda.firstElementChild.textContent = "Upcoming events in this view (" + events.length + ")";
    var list = view.agenda.lastElementChild;
    list.replaceChildren();
    if (!events.length) {
      var empty = document.createElement("li");
      empty.textContent = "No upcoming events in this calendar view.";
      list.appendChild(empty);
    }
    events.forEach(function (event) {
      var row = document.createElement("li");
      var action = document.createElement("button");
      var date = document.createElement("time");
      action.type = "button";
      action.textContent = event.title;
      action.addEventListener("click", function () {
        (event.item.querySelector("a[href]") || event.item).click();
      });
      date.dateTime = event.start.allDay ? calendarDayKey(event.start.date) : event.start.date.toISOString();
      date.textContent = event.start.date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
      if (!event.start.allDay) {
        date.textContent += " · " + event.start.date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
      } else if (event.displayTime) {
        date.textContent += " · " + event.displayTime;
      }
      row.append(date, action);
      list.appendChild(row);
    });
  }

  function updateCalendar(root, view) {
    var days = Array.from(root.querySelectorAll(CALENDAR_DAY));
    var logtime = isLogtimeCalendar(root);
    root.classList.add("i42-calendar");
    var totals = new Map();
    var supplied = new Set();
    if (logtime) {
      days.forEach(function (day) {
        var minutes = day.getAttribute("data-duration-minutes");
        if (minutes !== null && /^\d+$/.test(minutes)) {
          var date = day.getAttribute("data-date");
          totals.set(date, Number(minutes));
          supplied.add(date);
        }
      });
    }
    var events = new Map();
    var sessions = new Set();
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    root.querySelectorAll(CALENDAR_ITEM).forEach(function (item) {
      if (item.matches(CALENDAR_DAY) || (item.parentElement && item.parentElement.closest(CALENDAR_ITEM))) return;
      var titleNode = item.querySelector(".fc-event-title, .fc-title, .fc-list-event-title, .fc-list-item-title");
      var title = (item.getAttribute("data-event-title") || cleanText(titleNode || item)).trim();
      var start = calendarStart(item, days);
      if (!start || !title) return;
      var key = calendarDayKey(start.date);
      var href = item.getAttribute("href");
      var minutes = logtime ? calendarDuration(item, title) : null;
      var campusEvent = /\/events\//.test(href || "") || item.querySelector('a[href*="/events/"]') ||
        (minutes === null && item.hasAttribute("data-event-title"));
      if (logtime && !campusEvent) {
        var sessionKey = key + "|" + (item.getAttribute("data-event-id") || item.getAttribute("data-start"));
        if (Number.isFinite(minutes) && !supplied.has(key) && (!item.hasAttribute("data-start") || !sessions.has(sessionKey))) {
          totals.set(key, (totals.get(key) || 0) + minutes);
          sessions.add(sessionKey);
        }
      } else if (start.date >= (start.allDay ? today : now)) {
        var nativeTime = item.querySelector(".fc-event-time, .fc-time, .fc-list-event-time, .fc-list-item-time");
        var displayTime = nativeTime ? cleanText(nativeTime) : "";
        var eventKey = [start.date.getTime(), title, href, displayTime].join("|");
        if (!events.has(eventKey)) {
          events.set(eventKey, { key: eventKey, item: item, start: start, title: title, displayTime: displayTime });
        }
      }
    });
    drawCalendarDurations(root, days, totals);
    if (!logtime || events.size || view.agenda) {
      drawCalendarAgenda(root, view, Array.from(events.values()).sort(function (a, b) {
        return a.start.date - b.start.date;
      }));
    }
  }

  function clearCalendar(root, view) {
    if (view.agenda) view.agenda.remove();
    root.classList.remove("i42-calendar");
    root.querySelectorAll("[data-i42-calendar-logged]").forEach(function (day) {
      day.removeAttribute("data-i42-calendar-logged");
    });
    root.querySelectorAll(".i42-calendar-duration").forEach(function (badge) { badge.remove(); });
  }

  function clearCalendars() {
    calendarViews.forEach(function (view, root) { clearCalendar(root, view); });
    calendarViews.clear();
    clearProfileLogtime();
  }

  function updateCalendars() {
    var roots = Array.from(document.querySelectorAll(CALENDAR_ROOT)).filter(function (root) {
      return !root.querySelector(".fc, .rbc-calendar") && (
        root.matches(".fc, .rbc-calendar") || root.querySelector(CALENDAR_DAY)
      );
    });
    calendarViews.forEach(function (view, root) {
      if (roots.indexOf(root) !== -1) return;
      clearCalendar(root, view);
      calendarViews.delete(root);
    });
    roots.forEach(function (root) {
      var view = calendarViews.get(root) || {};
      updateCalendar(root, view);
      calendarViews.set(root, view);
    });
    return roots.length + updateProfileLogtime();
  }

  /* Append `?i42debug=1` to the page URL to see exactly what the enhancer sees. */
  function renderDebug(cards, calendars) {
    try {
      var panel = document.getElementById(DEBUG_ID);
      if (!/[?&]i42debug=1(?:&|$)/.test(window.location.search)) {
        if (panel) panel.remove();
        return;
      }
      if (!panel) {
        panel = document.createElement("div");
        panel.id = DEBUG_ID;
        panel.setAttribute("role", "status");
        var style = panel.style;
        style.position = "fixed";
        style.right = "12px";
        style.top = "12px";
        style.zIndex = "2147483647";
        style.maxWidth = "min(520px, calc(100% - 24px))";
        style.boxSizing = "border-box";
        style.padding = "14px 18px";
        style.border = "3px solid #171717";
        style.borderRadius = "10px";
        style.background = "#fff08a";
        style.color = "#171717";
        style.font = "700 clamp(16px, 4vw, 22px)/1.35 system-ui, sans-serif";
        style.whiteSpace = "pre-wrap";
        style.overflowWrap = "anywhere";
        style.pointerEvents = "none";
        (document.body || document.documentElement).appendChild(panel);
      }
      var html = document.documentElement;
      var headline = [
        "INTRA 42 DEBUG · " + I42.version,
        state.enabled ? "Calendars detected: " + calendars : "The extension is paused.",
        state.enabled && location.hostname === "profile-v3.intra.42.fr"
          ? "Profile: " + [
              ["banner", ".i42-profile-cover, .i42-profile-banner"],
              ["identity", ".i42-profile-name, .i42-profile-login"],
              ["stats", ".i42-profile-stats"],
              ["contact", ".i42-profile-contact"]
            ].map(function (part) {
              return part[0] + " " + (document.querySelector(part[1]) ? "found" : "missing");
            }).join(" · ")
          : "",
        state.enabled && location.hostname === "profile-v3.intra.42.fr"
          ? "Dashboard cards: " + Array.from(document.querySelectorAll(".i42-profile-dashboard-title"), cleanText).join(", ")
          : "",
        "Project cards detected: " + cards.length + "."
      ].filter(Boolean).join("\n");
      if (panel.textContent === headline) return;
      panel.textContent = headline;
      var lines = [
        headline,
        "host=" + window.location.hostname + " path=" + window.location.pathname,
        "enabled=" + state.enabled + " theme=" + state.theme,
        "attr=" +
          (html && html.getAttribute("data-i42-projects")) +
          " list=" +
          isProjectsListPage(),
        "route=" +
          isProjectsHostPath() +
          " home=" +
          isHomeDashboard() +
          " detail=" +
          isProjectDetailPath(),
        "cards=" + cards.length + " quests=" + queryAllDeep(".i42-quest").length
      ];
      for (var i = 0; i < Math.min(cards.length, 5); i++) {
        lines.push(
          "#" +
            i +
            " <" +
            cards[i].tagName.toLowerCase() +
            "> ." +
            String(cards[i].className || "").slice(0, 60) +
            " :: " +
            cleanText(cards[i]).slice(0, 60)
        );
      }
      console.log("[i42] debug", lines.join("\n"));
    } catch (err) {
      /* Debug output must never affect the page. */
    }
  }

  /*
   * Disconnect the observer while we touch the DOM so our own changes can
   * never schedule another pass. This was the cause of the runaway loop.
   */
  function runEnhancements() {
    if (cardObserver && observerRoot) {
      try {
        cardObserver.disconnect();
      } catch (err) {
        /* Observer may already be disconnected. */
      }
    }

    var cards = [];
    try {
      removeBottomDock();
      if (state.enabled && document.documentElement) {
        syncProjectsAttr(document.documentElement);
      }
      if (state.enabled && isProjectsListPage()) {
        cards = collectCards();
        for (var i = 0; i < cards.length; i++) {
          markCard(cards[i]);
        }
        if (document.body) {
          if (!projectFinder) projectFinder = createProjectFinder();
          projectFinder.update(cards);
        }
      } else {
        cleanupEnhancements();
        removeProjectFinder();
      }
      var calendars = state.enabled ? updateCalendars() : 0;
      updateProfileStyles();
      updateClusterSeatTarget();
      renderDebug(cards, calendars);
    } finally {
      if (cardObserver && observerRoot) {
        try {
          observePageContent();
        } catch (err) {
          /* Document may have been torn down. */
        }
      }
    }
  }

  function scheduleEnhance() {
    if (enhanceScheduled) {
      return;
    }
    enhanceScheduled = true;
    window.setTimeout(function () {
      enhanceScheduled = false;
      runEnhancements();
    }, 40);
  }

  function watchCards() {
    observerRoot = document.documentElement;
    if (!observerRoot || typeof MutationObserver === "undefined") {
      return;
    }
    cardObserver = new MutationObserver(function (mutations) {
      var pageChanged = mutations.some(function (mutation) {
        var node = mutation.target.nodeType === Node.ELEMENT_NODE ? mutation.target : mutation.target.parentElement;
        return node && !node.closest(".i42-finder, .i42-calendar-agenda, .i42-calendar-duration, .i42-logtime-month");
      });
      if (pageChanged) {
        scheduleEnhance();
      }
    });
    observePageContent();
  }

  function observePageContent() {
    cardObserver.observe(observerRoot, {
      childList: true,
      subtree: true,
      characterData: true,
      attributeFilter: [
        "datetime", "data-start", "data-start-date", "data-event-start", "data-event-title",
        "data-date", "data-duration-minutes", "data-end", "data-duration", "data-location-graph"
      ]
    });
  }

  function readCache() {
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      return null;
    }
  }

  function writeCache(value) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(value));
    } catch (err) {
      /* Storage can be unavailable in private mode — theming still works. */
    }
  }

  /* ------------------------------------------------------------------ */
  /* CSS variables                                                       */
  /* ------------------------------------------------------------------ */

  function clearVars() {
    var style = document.documentElement.style;
    for (var i = 0; i < appliedProps.length; i++) {
      style.removeProperty(appliedProps[i]);
    }
    appliedProps = [];
  }

  function setVars(pairs, important) {
    var style = document.documentElement.style;
    for (var i = 0; i < pairs.length; i++) {
      var name = pairs[i][0];
      if (important) {
        style.setProperty(name, pairs[i][1], "important");
      } else {
        style.setProperty(name, pairs[i][1]);
      }
      if (appliedProps.indexOf(name) === -1) {
        appliedProps.push(name);
      }
    }
  }

  function applyVars(theme) {
    clearVars();
    setVars(I42.varPairs(theme), false);
    if (state.accent) {
      setVars(I42.accentPairs(state.accent), true);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Applying state                                                      */
  /* ------------------------------------------------------------------ */

  function apply(next) {
    state = sanitize(next);

    var html = document.documentElement;
    if (!html) {
      return;
    }

    var active = state.enabled && state.theme && state.theme !== "off";
    if (!active) {
      clearVars();
      html.removeAttribute("data-i42-theme");
      html.removeAttribute("data-i42-mode");
      html.removeAttribute("data-i42-edges");
      html.removeAttribute("data-i42-sidebar");
      html.removeAttribute("data-i42-projects");
      if (html.getAttribute(DARK_MARKER) === "1") {
        html.classList.remove("dark");
        html.removeAttribute(DARK_MARKER);
      }
      cleanupEnhancements();
      removeProjectFinder();
      clearCalendars();
      updateProfileStyles();
      updateClusterSeatTarget();
      if (document.getElementById(DEBUG_ID)) scheduleEnhance();
      writeCache(state);
      return;
    }

    var theme = I42.byId[state.theme] || I42.themes[0];
    applyVars(theme);
    setLayoutAttrs(html);

    if (html.getAttribute("data-i42-theme") !== theme.id) {
      html.setAttribute("data-i42-theme", theme.id);
    }
    if (html.getAttribute("data-i42-mode") !== theme.mode) {
      html.setAttribute("data-i42-mode", theme.mode);
    }

    if (theme.mode === "dark") {
      if (!html.classList.contains("dark")) {
        html.classList.add("dark");
        html.setAttribute(DARK_MARKER, "1");
      }
    } else if (html.getAttribute(DARK_MARKER) === "1") {
      html.classList.remove("dark");
      html.removeAttribute(DARK_MARKER);
    }

    scheduleEnhance();

    writeCache(state);
  }

  /* Re-assert our attributes/variables if the app strips them. */
  function watchRoot() {
    var html = document.documentElement;
    if (!html || typeof MutationObserver === "undefined") {
      return;
    }

    var observer = new MutationObserver(function () {
      if (!state.enabled || !state.theme || state.theme === "off") {
        return;
      }
      var theme = I42.byId[state.theme];
      if (!theme) {
        return;
      }
      var missing =
        html.getAttribute("data-i42-theme") !== theme.id ||
        html.getAttribute("data-i42-mode") !== theme.mode ||
        html.getAttribute("data-i42-edges") !==
          (state.edges === "round" ? null : state.edges) ||
        html.getAttribute("data-i42-sidebar") !== null ||
        html.getAttribute("data-i42-projects") !==
          (isProjectsListPage() ? "levels" : null) ||
        (theme.mode === "dark" && !html.classList.contains("dark")) ||
        html.style.getPropertyValue("--i42-bg") !== theme.palette.bg;
      if (missing) {
        apply(state);
      }
    });

    observer.observe(html, {
      attributes: true,
      attributeFilter: [
        "class",
        "style",
        "data-i42-theme",
        "data-i42-mode",
        "data-i42-edges",
        "data-i42-sidebar",
        "data-i42-projects"
      ]
    });
  }

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */

  var cached = readCache();
  if (cached) {
    apply(cached);
  }

  function init() {
    if (!document.documentElement) {
      document.addEventListener("readystatechange", init, { once: true });
      return;
    }

    watchRoot();
    watchCards();
    if (isProfileHost()) {
      window.addEventListener("popstate", scheduleEnhance);
    }
    if (location.hostname === "meta.intra.42.fr") {
      window.addEventListener("hashchange", scheduleEnhance);
    }
    if (location.hostname === "profile-v3.intra.42.fr") {
      document.addEventListener("i42:profile-calendar-data", receiveProfileCalendar);
      document.dispatchEvent(new Event("i42:profile-calendar-request"));
    }
    if (location.hostname === "profile-v3.intra.42.fr" && typeof PerformanceObserver !== "undefined") {
      var resourceObserver = new PerformanceObserver(function (list) {
        if (logtimeResource(list.getEntries())) scheduleEnhance();
      });
      resourceObserver.observe({ entryTypes: ["resource"] });
    }
    scheduleEnhance();

    try {
      if (storage && storage.sync) {
        storage.sync.get(DEFAULTS, function (items) {
          if (api && api.runtime && api.runtime.lastError) {
            return;
          }
          apply(items);
        });
      }
    } catch (err) {
      /* Keep the cached theme if storage is unavailable. */
    }

    if (storage && storage.onChanged) {
      storage.onChanged.addListener(function (changes, area) {
        if (area !== "sync") {
          return;
        }
        var next = {
          enabled: state.enabled,
          theme: state.theme,
          accent: state.accent,
          edges: state.edges
        };
        var touched = false;
        ["enabled", "theme", "accent", "edges"].forEach(function (key) {
          if (changes[key]) {
            next[key] = changes[key].newValue;
            touched = true;
          }
        });
        if (touched) {
          apply(next);
        }
      });
    }

    window.addEventListener("pageshow", function () {
      var html = document.documentElement;
      if (
        state.enabled &&
        html &&
        html.getAttribute("data-i42-theme") !== state.theme
      ) {
        apply(state);
      }
    });
  }

  if (document.documentElement) {
    init();
  } else {
    document.addEventListener("readystatechange", init, { once: true });
  }
})();
