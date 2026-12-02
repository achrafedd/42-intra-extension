/*
 * Intra 42 Themes — theme catalog and color helpers.
 *
 * Loaded as a classic script (no modules) both by the content script and by
 * the popup, so the definitions live in exactly one place.
 */
(function (root) {
  "use strict";

  /* ------------------------------------------------------------------ */
  /* Color helpers                                                       */
  /* ------------------------------------------------------------------ */

  function parseHex(hex) {
    var h = String(hex).replace("#", "");
    if (h.length === 3) {
      h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    }
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16)
    ];
  }

  function toHex(rgb) {
    return (
      "#" +
      rgb
        .map(function (v) {
          var n = Math.max(0, Math.min(255, Math.round(v)));
          return (n < 16 ? "0" : "") + n.toString(16);
        })
        .join("")
    );
  }

  /** Linear blend: t = 0 returns a, t = 1 returns b. */
  function mix(a, b, t) {
    var A = parseHex(a);
    var B = parseHex(b);
    return toHex([
      A[0] + (B[0] - A[0]) * t,
      A[1] + (B[1] - A[1]) * t,
      A[2] + (B[2] - A[2]) * t
    ]);
  }

  function luminance(hex) {
    var c = parseHex(hex).map(function (v) {
      v = v / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }

  /** Readable foreground for a given background. */
  function contrastText(hex) {
    var adjustedLuminance = luminance(hex) + 0.05;
    var blackContrast = adjustedLuminance / 0.05;
    var whiteContrast = 1.05 / adjustedLuminance;
    return blackContrast >= whiteContrast ? "#000000" : "#ffffff";
  }

  function isHex(value) {
    return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);
  }

  /**
   * Convert a hex color to the "H S% L%" triplet format used by shadcn/ui
   * CSS variables (so `hsl(var(--background))` keeps working).
   */
  function hslTriplet(hex) {
    var rgb = parseHex(hex).map(function (v) {
      return v / 255;
    });
    var r = rgb[0];
    var g = rgb[1];
    var b = rgb[2];
    var max = Math.max(r, g, b);
    var min = Math.min(r, g, b);
    var d = max - min;
    var h = 0;
    var s = 0;
    var l = (max + min) / 2;

    if (d !== 0) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) {
        h = (g - b) / d + (g < b ? 6 : 0);
      } else if (max === g) {
        h = (b - r) / d + 2;
      } else {
        h = (r - g) / d + 4;
      }
      h *= 60;
    }

    return (
      Math.round(h) +
      " " +
      Math.round(s * 100) +
      "% " +
      Math.round(l * 100) +
      "%"
    );
  }

  /* ------------------------------------------------------------------ */
  /* Theme catalog                                                       */
  /* ------------------------------------------------------------------ */

  /*
   * Only a handful of colors need to be written per theme. Everything else
   * (hover states, inputs, code blocks, readable button text, ...) is derived
   * in resolveTheme() below.
   */
  var THEMES = [
    {
      id: "midnight",
      name: "Midnight",
      mode: "dark",
      palette: {
        bg: "#0b0f14",
        surface: "#111820",
        text: "#e6edf3",
        muted: "#93a1b1",
        border: "#1f2a35",
        primary: "#00babc",
        primaryFg: "#ffffff"
      }
    },
    {
      id: "amoled",
      name: "AMOLED",
      mode: "dark",
      palette: {
        bg: "#000000",
        surface: "#0a0a0a",
        text: "#f2f2f2",
        muted: "#8b8b8b",
        border: "#1c1c1c",
        primary: "#00babc",
        primaryFg: "#ffffff"
      }
    },
    {
      id: "dracula",
      name: "Dracula",
      mode: "dark",
      palette: {
        bg: "#282a36",
        surface: "#21222c",
        text: "#f8f8f2",
        muted: "#6272a4",
        border: "#44475a",
        primary: "#bd93f9",
        primaryFg: "#21222c"
      }
    },
    {
      id: "nord",
      name: "Nord",
      mode: "dark",
      palette: {
        bg: "#2e3440",
        surface: "#3b4252",
        text: "#eceff4",
        muted: "#a3abbd",
        border: "#4c566a",
        primary: "#88c0d0",
        primaryFg: "#2e3440"
      }
    },
    {
      id: "catppuccin",
      name: "Catppuccin",
      mode: "dark",
      palette: {
        bg: "#1e1e2e",
        surface: "#181825",
        text: "#cdd6f4",
        muted: "#a6adc8",
        border: "#313244",
        primary: "#cba6f7",
        primaryFg: "#1e1e2e"
      }
    },
    {
      id: "gruvbox",
      name: "Gruvbox",
      mode: "dark",
      palette: {
        bg: "#282828",
        surface: "#1d2021",
        text: "#ebdbb2",
        muted: "#a89984",
        border: "#3c3836",
        primary: "#fabd2f",
        primaryFg: "#282828"
      }
    },
    {
      id: "tokyonight",
      name: "Tokyo Night",
      mode: "dark",
      palette: {
        bg: "#1a1b26",
        surface: "#16161e",
        text: "#c0caf5",
        muted: "#565f89",
        border: "#292e42",
        primary: "#7aa2f7",
        primaryFg: "#1a1b26"
      }
    },
    {
      id: "rosepine",
      name: "Rosé Pine",
      mode: "dark",
      palette: {
        bg: "#191724",
        surface: "#1f1d2e",
        text: "#e0def4",
        muted: "#908caa",
        border: "#26233a",
        primary: "#c4a7e7",
        primaryFg: "#191724"
      }
    },
    {
      id: "solarized",
      name: "Solarized",
      mode: "dark",
      palette: {
        bg: "#002b36",
        surface: "#073642",
        text: "#93a1a1",
        muted: "#657b83",
        border: "#0f4b5b",
        primary: "#268bd2",
        primaryFg: "#ffffff"
      }
    },
    {
      id: "arcade",
      name: "Arcade",
      mode: "dark",
      palette: {
        bg: "#0d0221",
        surface: "#1a0b3d",
        text: "#f8f7ff",
        muted: "#a58ad6",
        border: "#3a1d6e",
        primary: "#ff2e88",
        primaryFg: "#180021",
        hover: "#321459",
        success: "#39ff88",
        warning: "#ffd23f",
        danger: "#ff4d6d"
      }
    },
    {
      id: "cyberpunk",
      name: "Cyberpunk",
      mode: "dark",
      palette: {
        bg: "#050b14",
        surface: "#0b1626",
        text: "#d7f7ff",
        muted: "#6fa8b8",
        border: "#16344a",
        primary: "#00e5ff",
        primaryFg: "#03121a",
        hover: "#113b4d",
        success: "#00ffa3",
        warning: "#ffd166",
        danger: "#ff3c81"
      }
    },
    {
      id: "matrix",
      name: "Matrix",
      mode: "dark",
      palette: {
        bg: "#000000",
        surface: "#04150a",
        text: "#8cff9e",
        muted: "#3f8f52",
        border: "#0b3b1a",
        primary: "#39ff14",
        primaryFg: "#001a05",
        hover: "#0b4017",
        success: "#39ff14",
        warning: "#c8ff4d",
        danger: "#ff4d4d"
      }
    },
    {
      id: "vaporwave",
      name: "Vaporwave",
      mode: "dark",
      palette: {
        bg: "#1b1033",
        surface: "#2a1b4d",
        text: "#f7e6ff",
        muted: "#b79ad6",
        border: "#49306b",
        primary: "#ff71ce",
        primaryFg: "#1b1033",
        hover: "#4a2a6b",
        success: "#7cf7d0",
        warning: "#ffe08a",
        danger: "#ff6b8a"
      }
    },
    {
      id: "retroamber",
      name: "Retro Amber",
      mode: "dark",
      palette: {
        bg: "#120c04",
        surface: "#1e1508",
        text: "#ffcc7a",
        muted: "#a8793a",
        border: "#3d2a12",
        primary: "#ffb000",
        primaryFg: "#1a1000",
        hover: "#3d2a0d",
        success: "#ffd23f",
        warning: "#ff8c00",
        danger: "#ff5c35"
      }
    },
    {
      id: "paper",
      name: "Paper",
      mode: "light",
      palette: {
        bg: "#f5f3ee",
        surface: "#ffffff",
        text: "#1f2328",
        muted: "#6e7781",
        border: "#d8d4ca",
        primary: "#0a7ea4",
        primaryFg: "#ffffff"
      }
    }
  ];

  function resolveTheme(theme) {
    var p = theme.palette;
    var dark = theme.mode !== "light";

    var resolved = {
      bg: p.bg,
      surface: p.surface,
      surface2: p.surface2 || mix(p.surface, p.text, dark ? 0.08 : 0.05),
      sidebar: p.sidebar || mix(p.bg, "#000000", dark ? 0.35 : 0.04),
      text: p.text,
      muted: p.muted || mix(p.text, p.bg, 0.45),
      border: p.border || mix(p.surface, p.text, 0.18),
      input: p.input || mix(p.surface, p.bg, 0.5),
      /* Strong enough to read as a hover on dark project cards. */
      hover: p.hover || mix(p.surface, p.primary, dark ? 0.22 : 0.1),
      primary: p.primary,
      primaryFg: p.primaryFg || contrastText(p.primary),
      code: p.code || mix(p.bg, p.surface, 0.65),
      success: p.success || (dark ? "#3fb950" : "#1a7f37"),
      warning: p.warning || (dark ? "#d29922" : "#9a6700"),
      danger: p.danger || (dark ? "#f85149" : "#cf222e")
    };

    return {
      id: theme.id,
      name: theme.name,
      mode: theme.mode,
      palette: resolved
    };
  }

  var themes = THEMES.map(resolveTheme);
  var byId = Object.create(null);
  themes.forEach(function (theme) {
    byId[theme.id] = theme;
  });

  /* ------------------------------------------------------------------ */
  /* CSS variable generation                                             */
  /* ------------------------------------------------------------------ */

  function varPairs(theme) {
    var p = theme.palette;
    return [
      /* Extension variables used by base.css */
      ["--i42-bg", p.bg],
      ["--i42-surface", p.surface],
      ["--i42-surface-2", p.surface2],
      ["--i42-sidebar", p.sidebar],
      ["--i42-text", p.text],
      ["--i42-muted", p.muted],
      ["--i42-border", p.border],
      ["--i42-input", p.input],
      ["--i42-hover", p.hover],
      ["--i42-primary", p.primary],
      ["--i42-primary-fg", p.primaryFg],
      ["--i42-code", p.code],
      ["--i42-success", p.success],
      ["--i42-warning", p.warning],
      ["--i42-danger", p.danger],

      /* Intra V3 / shadcn tokens (HSL triplets) */
      ["--background", hslTriplet(p.bg)],
      ["--foreground", hslTriplet(p.text)],
      ["--card", hslTriplet(p.surface)],
      ["--card-foreground", hslTriplet(p.text)],
      ["--popover", hslTriplet(p.surface2)],
      ["--popover-foreground", hslTriplet(p.text)],
      ["--muted", hslTriplet(p.surface2)],
      ["--muted-foreground", hslTriplet(p.muted)],
      ["--accent", hslTriplet(p.surface2)],
      ["--accent-foreground", hslTriplet(p.text)],
      ["--secondary", hslTriplet(p.surface2)],
      ["--secondary-foreground", hslTriplet(p.text)],
      ["--primary", hslTriplet(p.primary)],
      ["--primary-foreground", hslTriplet(p.primaryFg)],
      ["--destructive", hslTriplet(p.danger)],
      ["--destructive-foreground", hslTriplet("#ffffff")],
      ["--input", hslTriplet(p.input)],
      ["--border", hslTriplet(p.border)],
      ["--ring", hslTriplet(p.primary)],
      ["--legacy-main", hslTriplet(p.primary)],
      ["--bi-sidebar", hslTriplet(p.sidebar)],
      ["--bi-input", hslTriplet(p.input)],

      /* Legacy intra (Bootstrap-era pages such as profile.intra.42.fr) */
      ["--body-background-color", p.bg],
      ["--container-background-color", p.surface],
      ["--list-odd-background-color", p.surface2],
      ["--list-hover-background-color", p.hover],
      ["--input-background-color", p.input],
      ["--input-background-color-disabled", p.surface2],
      ["--input-border-color", p.border],
      ["--input-text-color", p.text],
      ["--general-border-color", p.border],
      ["--text-color", p.text],
      ["--secondary-text-color", p.muted],
      ["--tertiary-text-color", p.muted],
      ["--top-navbar-background-color", p.surface],
      ["--left-navbar-background-color", p.sidebar],
      ["--left-navbar-icon-color", p.muted],
      ["--theme-color", p.primary],
      ["--theme-color-dark", p.primary],
      ["--success-color", p.success],
      ["--warning-color", p.warning],
      ["--fail-color", p.danger],
      ["--danger-color", p.danger],
      ["--scrollbar-background-color", p.bg],
      ["--scrollbar-thumb-color", p.border],
      ["--scrollbar-thumb-color-hover", p.muted]
    ];
  }

  /** Same variables, serialized for a <style> element (used by the demo). */
  function varsFor(theme) {
    return varPairs(theme)
      .map(function (pair) {
        return pair[0] + ":" + pair[1];
      })
      .join(";");
  }

  function selectorFor(theme) {
    return theme.mode === "light"
      ? 'html[data-i42-theme="' + theme.id + '"]'
      : 'html.dark[data-i42-theme="' + theme.id + '"]';
  }

  /** Full stylesheet containing the variables of every theme. */
  function varsCss() {
    return themes
      .map(function (theme) {
        return selectorFor(theme) + "{" + varsFor(theme) + "}";
      })
      .join("\n");
  }

  /** Accent override variables, applied on top of the active theme. */
  function accentPairs(accent) {
    if (!isHex(accent)) {
      return [];
    }
    var fg = contrastText(accent);
    return [
      ["--i42-primary", accent],
      ["--i42-primary-fg", fg],
      ["--primary", hslTriplet(accent)],
      ["--primary-foreground", hslTriplet(fg)],
      ["--ring", hslTriplet(accent)],
      ["--legacy-main", hslTriplet(accent)],
      ["--theme-color", accent],
      ["--theme-color-dark", accent]
    ];
  }

  root.I42 = {
    version: "1.0.19",
    themes: themes,
    byId: byId,
    defaultTheme: "midnight",
    varPairs: varPairs,
    varsFor: varsFor,
    varsCss: varsCss,
    accentPairs: accentPairs,
    color: {
      mix: mix,
      luminance: luminance,
      contrastText: contrastText,
      hsl: hslTriplet
    }
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
