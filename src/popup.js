/*
 * Intra 42 Themes — popup logic.
 */
(function () {
  "use strict";

  var I42 = globalThis.I42;
  /*
   * Prefer the `chrome` namespace: it exists in Chrome and Firefox and
   * supports callbacks in both. Firefox's `browser` namespace is Promise-only.
   */
  var api = globalThis.chrome || globalThis.browser;

  /*
   * chrome.storage.sync when running as an extension. The in-memory fallback
   * keeps the popup usable when it is opened directly (design preview).
   */
  var store = (function () {
    try {
      if (api && api.storage && api.storage.sync) {
        return api.storage.sync;
      }
    } catch (err) {
      /* fall through */
    }
    var memory = {};
    return {
      get: function (defaults, callback) {
        var out = {};
        Object.keys(defaults).forEach(function (key) {
          out[key] = defaults[key];
        });
        Object.keys(memory).forEach(function (key) {
          out[key] = memory[key];
        });
        setTimeout(function () {
          callback(out);
        }, 0);
      },
      set: function (payload, callback) {
        Object.keys(payload).forEach(function (key) {
          memory[key] = payload[key];
        });
        if (callback) {
          setTimeout(callback, 0);
        }
      }
    };
  })();

  var onChanged =
    api && api.storage && api.storage.onChanged ? api.storage.onChanged : null;

  var LAYOUT_EDGES = ["round", "square"];
  var DEFAULTS = {
    enabled: true,
    theme: I42.defaultTheme,
    accent: null,
    edges: "round"
  };
  var ACCENTS = [
    "#00babc",
    "#7aa2f7",
    "#bd93f9",
    "#ff79c6",
    "#3fb950",
    "#f0883e",
    "#f85149"
  ];

  var state = sanitize(DEFAULTS);

  var settings = document.getElementById("settings");
  var preview = document.getElementById("preview");
  var themeStatus = document.getElementById("theme-status");
  var grid = document.getElementById("themes");
  var filters = document.getElementById("filters");
  var enabledEl = document.getElementById("enabled");
  var swatches = document.getElementById("swatches");
  var statusEl = document.getElementById("status");
  var layoutReset = document.getElementById("layout-reset");
  var edgesEl = document.getElementById("edges");
  var statusTimer = null;

  /* ------------------------------------------------------------------ */
  /* Persistence                                                        */
  /* ------------------------------------------------------------------ */

  function pick(value, allowed, fallback) {
    return allowed.indexOf(value) !== -1 ? value : fallback;
  }

  function sanitize(raw) {
    var out = {
      enabled: raw && raw.enabled !== false,
      theme: raw && typeof raw.theme === "string" ? raw.theme : DEFAULTS.theme,
      accent:
        raw && typeof raw.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(raw.accent)
          ? raw.accent.toLowerCase()
          : null,
      edges: pick(raw && raw.edges, LAYOUT_EDGES, DEFAULTS.edges)
    };
    if (!I42.byId[out.theme]) {
      out.theme = DEFAULTS.theme;
    }
    return out;
  }

  function flash(message, isError) {
    statusEl.textContent = message;
    statusEl.classList.add("show");
    statusEl.classList.toggle("is-error", Boolean(isError));
    clearTimeout(statusTimer);
    if (isError) {
      return;
    }
    statusTimer = setTimeout(function () {
      statusEl.classList.remove("show");
    }, 1400);
  }

  function update(payload) {
    Object.assign(state, payload);
    render();
    try {
      store.set(payload, function () {
        if (api && api.runtime && api.runtime.lastError) {
          flash("Could not save", true);
          return;
        }
        flash("Saved");
      });
    } catch (err) {
      flash("Could not save", true);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Rendering                                                          */
  /* ------------------------------------------------------------------ */

  function buildPreview(theme) {
    var p = theme.palette;

    var prev = document.createElement("span");
    prev.className = "prev";
    prev.style.backgroundColor = p.bg;

    var side = document.createElement("span");
    side.className = "prev-side";
    side.style.backgroundColor = p.sidebar;

    var body = document.createElement("span");
    body.className = "prev-body";

    var line1 = document.createElement("span");
    line1.className = "prev-line";
    line1.style.backgroundColor = p.text;

    var line2 = document.createElement("span");
    line2.className = "prev-line short";
    line2.style.backgroundColor = p.muted;

    var pill = document.createElement("span");
    pill.className = "prev-pill";
    pill.style.backgroundColor = p.primary;

    body.appendChild(line1);
    body.appendChild(line2);
    body.appendChild(pill);
    prev.appendChild(side);
    prev.appendChild(body);

    return prev;
  }

  function buildCard(theme) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "theme";
    btn.dataset.theme = theme.id;
    btn.dataset.mode = theme.mode;
    btn.setAttribute("aria-pressed", "false");
    btn.title = theme.name + (theme.mode === "light" ? " (light)" : " (dark)");

    var name = document.createElement("span");
    name.className = "name";
    name.textContent = theme.name;

    btn.appendChild(buildPreview(theme));
    btn.appendChild(name);

    btn.addEventListener("click", function () {
      update({ theme: theme.id, enabled: true });
    });

    return btn;
  }

  function buildSwatch(color, isAuto) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "swatch" + (isAuto ? " auto" : "");
    btn.dataset.accent = isAuto ? "" : color;
    btn.title = isAuto ? "Use the theme accent" : color;
    btn.setAttribute("aria-label", isAuto ? "Use theme accent" : "Accent " + color);
    if (isAuto) {
      btn.textContent = "A";
    } else {
      btn.style.backgroundColor = color;
    }
    btn.addEventListener("click", function () {
      update({ accent: isAuto ? null : color });
    });
    return btn;
  }

  function buildCustomColor() {
    var wrap = document.createElement("label");
    wrap.className = "custom-color";
    wrap.title = "Custom accent";

    var plus = document.createElement("span");
    plus.textContent = "+";
    plus.setAttribute("aria-hidden", "true");

    var input = document.createElement("input");
    input.type = "color";
    input.id = "accent-custom";
    input.setAttribute("aria-label", "Custom accent color");
    input.addEventListener("input", function () {
      renderPreview(I42.byId[state.theme], input.value);
    });
    input.addEventListener("change", function () {
      update({ accent: input.value.toLowerCase() });
    });

    wrap.appendChild(plus);
    wrap.appendChild(input);
    return wrap;
  }

  function renderPreview(theme, accent) {
    var color = accent || theme.palette.primary;
    ["bg", "surface", "sidebar", "text", "muted", "border"].forEach(function (key) {
      preview.style.setProperty("--preview-" + key, theme.palette[key]);
    });
    preview.style.setProperty("--preview-accent", color);
    preview.style.setProperty("--preview-accent-text", I42.color.contrastText(color));
    preview.style.setProperty("--preview-radius", state.edges === "square" ? "0px" : "8px");
  }

  function render() {
    var theme = I42.byId[state.theme];
    themeStatus.textContent = state.enabled ? theme.name + " enabled" : "Theme paused";
    enabledEl.checked = state.enabled;
    renderPreview(theme, state.accent);

    Array.prototype.forEach.call(grid.children, function (card) {
      var active = card.dataset.theme === state.theme;
      card.classList.toggle("is-active", active);
      card.setAttribute("aria-pressed", String(active));
    });

    Array.prototype.forEach.call(swatches.children, function (el) {
      if (el.classList.contains("custom-color")) {
        return;
      }
      var value = el.dataset.accent;
      var active = value === "" ? state.accent === null : value === state.accent;
      el.classList.toggle("is-active", active);
      el.setAttribute("aria-pressed", String(active));
    });

    var custom = document.getElementById("accent-custom");
    custom.value = state.accent || theme.palette.primary;
    var hasCustomAccent = state.accent !== null && ACCENTS.indexOf(state.accent) === -1;
    custom.parentElement.classList.toggle("is-active", hasCustomAccent);
    custom.parentElement.style.setProperty("--custom-accent", custom.value);

    edgesEl.value = state.edges;
    layoutReset.disabled = state.edges === DEFAULTS.edges;
  }

  /* ------------------------------------------------------------------ */
  /* Wiring                                                             */
  /* ------------------------------------------------------------------ */

  I42.themes.forEach(function (theme) {
    grid.appendChild(buildCard(theme));
  });

  filters.addEventListener("click", function (event) {
    var filter = event.target.closest("button[data-mode]");
    if (!filter) {
      return;
    }
    var mode = filter.dataset.mode;
    Array.prototype.forEach.call(filters.children, function (button) {
      button.setAttribute("aria-pressed", String(button === filter));
    });
    Array.prototype.forEach.call(grid.children, function (card) {
      card.hidden = mode !== "all" && card.dataset.mode !== mode;
    });
  });

  swatches.appendChild(buildSwatch(null, true));
  ACCENTS.forEach(function (color) {
    swatches.appendChild(buildSwatch(color, false));
  });
  swatches.appendChild(buildCustomColor());

  enabledEl.addEventListener("change", function () {
    update({ enabled: enabledEl.checked });
  });

  edgesEl.addEventListener("change", function () {
    update({ edges: edgesEl.value });
  });

  layoutReset.addEventListener("click", function () {
    update({ edges: DEFAULTS.edges });
  });

  if (onChanged) {
    onChanged.addListener(function (changes, area) {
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
        state = sanitize(next);
        render();
      }
    });
  }

  function finishLoading(items) {
    state = sanitize(items);
    render();
    settings.disabled = false;
    enabledEl.disabled = false;
  }

  render();
  try {
    store.get(DEFAULTS, function (items) {
      if (api && api.runtime && api.runtime.lastError) {
        finishLoading(state);
        flash("Could not load settings", true);
        return;
      }
      finishLoading(items);
    });
  } catch (err) {
    finishLoading(state);
    flash("Could not load settings", true);
  }
})();
