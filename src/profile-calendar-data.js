/* Read only the calendar responses that the v3 application already requests. */
(function () {
  "use strict";

  var pageFetch = window.fetch;
  var logtime = null;
  var events = new Map();

  function publish() {
    document.dispatchEvent(new CustomEvent("i42:profile-calendar-data", {
      detail: JSON.stringify({
        logtime: logtime && logtime.path === location.pathname ? logtime.data : null,
        events: location.pathname === "/" ? Array.from(events.values()) : []
      })
    }));
  }

  function collectEvents(node, depth) {
    if (!node || typeof node !== "object" || depth > 6 || events.size >= 300) return;
    var date = node.begin_at || node.beginAt || node.start_at || node.startAt || node.start;
    if (typeof node.name === "string" && typeof date === "string" && node.id != null) {
      events.set(String(node.id), { name: node.name, date: date });
      return;
    }
    Object.values(node).forEach(function (child) { collectEvents(child, depth + 1); });
  }

  window.fetch = function (input) {
    var result = pageFetch.apply(this, arguments);
    var path = location.pathname;
    var url;
    try {
      url = new URL(input instanceof Request ? input.url : input, location.href);
    } catch (err) {
      return result;
    }
    if (url.protocol !== "https:" || !/(^|\.)intra\.42\.fr$/i.test(url.hostname)) return result;
    var isLogtime = /\/locations_stats(?:\.json)?\/?$/.test(url.pathname);
    var isEvents = path === "/" && /\/(?:events|calendar)(?:[/.]|$)/.test(url.pathname);
    if (!isLogtime && !isEvents) return result;

    result.then(function (response) {
      if (!response.ok || path !== location.pathname) return;
      return response.clone().json().then(function (raw) {
        if (path !== location.pathname || !raw || typeof raw !== "object") return;
        if (isLogtime) {
          var daily = raw.locations_stats || (raw.data && raw.data.locations_stats) || raw;
          var data = {};
          Object.keys(daily).forEach(function (day) {
            if (/^\d{4}-\d{2}-\d{2}$/.test(day) && typeof daily[day] === "string") data[day] = daily[day];
          });
          logtime = { path: path, data: data };
        } else {
          collectEvents(raw, 0);
        }
        publish();
      });
    }).catch(function () {});
    return result;
  };

  document.addEventListener("i42:profile-calendar-request", publish);
})();
