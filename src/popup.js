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

  var state = {
    enabled: true,
    theme: I42.defaultTheme,
    accent: null,
    edges: "round"
  };

  var grid = document.getElementById("themes");
  var enabledEl = document.getElementById("enabled");
  var swatches = document.getElementById("swatches");
  var accentReset = document.getElementById("accent-reset");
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

  function flash(message) {
    statusEl.textContent = message;
    statusEl.classList.add("show");
    if (statusTimer) {
      clearTimeout(statusTimer);
    }
    statusTimer = setTimeout(function () {
      statusEl.classList.remove("show");
    }, 1400);
  }

  function save() {
    var payload = {
      enabled: state.enabled,
      theme: state.theme,
      accent: state.accent,
      edges: state.edges
    };
    try {
      store.set(payload, function () {
        if (api && api.runtime && api.runtime.lastError) {
          flash("Could not save");
          return;
        }
        flash("Saved");
      });
    } catch (err) {
      flash("Could not save");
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
    btn.setAttribute("aria-pressed", "false");
    btn.title = theme.name + (theme.mode === "light" ? " (light)" : " (dark)");

    var name = document.createElement("span");
    name.className = "name";
    name.textContent = theme.name;

    btn.appendChild(buildPreview(theme));
    btn.appendChild(name);

    btn.addEventListener("click", function () {
      state.theme = theme.id;
      state.enabled = true;
      render();
      save();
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
      state.accent = isAuto ? null : color;
      render();
      save();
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
      state.accent = input.value.toLowerCase();
      render();
      save();
    });

    wrap.appendChild(plus);
    wrap.appendChild(input);
    return wrap;
  }

  function render() {
    document.body.classList.toggle("is-disabled", !state.enabled);
    enabledEl.checked = state.enabled;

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
    });

    var custom = document.getElementById("accent-custom");
    if (custom) {
      var theme = I42.byId[state.theme] || I42.themes[0];
      custom.value = state.accent || theme.palette.primary;
    }

    edgesEl.value = state.edges;
    layoutReset.disabled = state.edges === DEFAULTS.edges;

    accentReset.disabled = state.accent === null;
  }

  /* ------------------------------------------------------------------ */
  /* Wiring                                                             */
  /* ------------------------------------------------------------------ */

  I42.themes.forEach(function (theme) {
    grid.appendChild(buildCard(theme));
  });

  swatches.appendChild(buildSwatch(null, true));
  ACCENTS.forEach(function (color) {
    swatches.appendChild(buildSwatch(color, false));
  });
  swatches.appendChild(buildCustomColor());

  enabledEl.addEventListener("change", function () {
    state.enabled = enabledEl.checked;
    render();
    save();
  });

  accentReset.addEventListener("click", function () {
    state.accent = null;
    render();
    save();
  });

  function bindLayout(select, key) {
    select.addEventListener("change", function () {
      state[key] = select.value;
      render();
      save();
    });
  }

  bindLayout(edgesEl, "edges");

  layoutReset.addEventListener("click", function () {
    state.edges = DEFAULTS.edges;
    render();
    save();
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

  try {
    store.get(DEFAULTS, function (items) {
      state = sanitize(items);
      render();
    });
  } catch (err) {
    render();
  }

  render();
})();
