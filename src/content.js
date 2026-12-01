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
   * page (even though it has a "Projects" widget) and individual project or
   * subject detail pages are excluded. The fixture marker lets the local e2e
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
    if (
      host === "profile.intra.42.fr" ||
      host === "profile-v3.intra.42.fr"
    ) {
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
          /^(?:my\s+)?(?:projects?|marks?|mes\s+projets?)\b/i.test(label) ||
          /recommended\s+projects?/i.test(label) ||
          /projets?\s+recommand/i.test(label)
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
    var nodes = card.querySelectorAll(
      '[data-xp], [data-experience], [data-points], [class*="experience"], [class*="points"], [class*="xp"], [title*="XP"], [title*="points"]'
    );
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
          node: node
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
      ? (nativeStatusText || (chips && chips[0]) || "ACTIVE QUEST").toUpperCase()
      : (cached && cached.subtitle) ||
        (chips && chips.length ? chips.slice(0, 2).join(" · ").toUpperCase() : "CORE QUEST");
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

      var hairlineSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      hairlineSvg.setAttribute("class", "i42-rec-hairline-svg i42-rec-ui");
      hairlineSvg.setAttribute("viewBox", "0 0 240 320");
      hairlineSvg.setAttribute("preserveAspectRatio", "none");
      hairlineSvg.setAttribute("aria-hidden", "true");
      var hairlinePoly = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
      hairlinePoly.setAttribute(
        "points",
        "12,1 228,1 239,12 239,308 228,319 12,319 1,308 1,12"
      );
      hairlinePoly.setAttribute("vector-effect", "non-scaling-stroke");
      hairlineSvg.appendChild(hairlinePoly);

      var ticks = document.createElement("div");
      ticks.className = "i42-rec-ticks i42-rec-ui";
      ticks.setAttribute("aria-hidden", "true");
      for (var t = 0; t < 5; t++) {
        ticks.appendChild(document.createElement("span"));
      }

      var divider = document.createElement("div");
      divider.className = "i42-rec-divider i42-rec-ui";
      divider.setAttribute("aria-hidden", "true");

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
      var rewardLabel = document.createElement("span");
      rewardLabel.className = "i42-rec-reward-label";
      reward.appendChild(xpVal);
      reward.appendChild(rewardLabel);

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
      btnSubject.textContent = "VIEW SUBJECT";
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

      host.appendChild(hairlineSvg);
      host.appendChild(ticks);
      host.appendChild(divider);
      host.appendChild(subtitle);
      host.appendChild(desc);
      host.appendChild(spacer);
      host.appendChild(reward);
      host.appendChild(actions);

      rec = {
        frame: frame,
        box: box,
        row: row,
        subtitle: subtitle,
        desc: desc,
        xpVal: xpVal,
        rewardLabel: rewardLabel,
        actions: actions,
        btnAccept: btnAccept,
        btnSubject: btnSubject,
        nodes: [hairlineSvg, ticks, divider, subtitle, desc, spacer, reward, actions]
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
    if (effectiveXp) {
      rec.xpVal.textContent = "+" + effectiveXp + " XP";
      rec.xpVal.classList.remove("is-empty");
      rec.rewardLabel.textContent = "REWARD";
    } else {
      rec.xpVal.textContent = isOpenTeam ? "TEAM ACTIVE" : "QUEST READY";
      rec.xpVal.classList.add("is-empty");
      rec.rewardLabel.textContent = isOpenTeam ? "OPEN TEAM" : "RECOMMENDED";
    }
    rec.btnAccept.textContent = isOpenTeam ? "OPEN TEAM" : "ACCEPT QUEST";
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
        fallbackAccept.setAttribute("aria-label", "Accept quest");
        fallbackAccept.textContent = "Accept quest";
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

  /* Never restyle the left sidebar or an "In Progress" navigation widget. */
  function inNavigation(node) {
    var current = node;
    while (current && current !== document.documentElement) {
      if (
        current.tagName === "NAV" ||
        current.getAttribute("role") === "navigation" ||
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
      if (isInjectedAction(control)) {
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

  /* Append `?i42debug=1` to the page URL to see exactly what the enhancer sees. */
  function renderDebug(cards) {
    try {
      if (!/[?&]i42debug=1(?:&|$)/.test(window.location.search)) {
        return;
      }
      var panel = document.getElementById(DEBUG_ID);
      if (!panel) {
        panel = document.createElement("div");
        panel.id = DEBUG_ID;
        panel.setAttribute("role", "status");
        var style = panel.style;
        style.position = "fixed";
        style.left = "8px";
        style.bottom = "8px";
        style.zIndex = "2147483647";
        style.maxWidth = "420px";
        style.padding = "8px 10px";
        style.border = "2px solid #ff2e88";
        style.borderRadius = "6px";
        style.background = "#0d0221";
        style.color = "#fff";
        style.font = "11px/1.4 ui-monospace, monospace";
        style.whiteSpace = "pre-wrap";
        style.pointerEvents = "none";
        (document.body || document.documentElement).appendChild(panel);
      }
      var html = document.documentElement;
      var lines = [
        "i42 debug",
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
      panel.textContent = lines.join("\n");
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
      } else {
        cleanupEnhancements();
      }
      renderDebug(cards);
    } finally {
      if (cardObserver && observerRoot) {
        try {
          cardObserver.observe(observerRoot, { childList: true, subtree: true });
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
    cardObserver = new MutationObserver(function () {
      scheduleEnhance();
    });
    cardObserver.observe(observerRoot, { childList: true, subtree: true });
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
