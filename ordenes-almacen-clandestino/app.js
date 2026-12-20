(function () {
  "use strict";

  var NAME_KEY = "almacen.name";
  var state = {
    tab: "orders",
    data: { orders: [], availability: [], meetings: [], notices: [] },
    orderFilter: "abiertas",
    meetingFilter: "proximas",
    editing: null,
  };
  var TITLES = { orders: "Órdenes de trabajo", availability: "Disponibilidad", meetings: "Reuniones", notices: "Avisos" };
  var PRIORITY = { baja: "Baja", normal: "Normal", alta: "Alta", urgente: "Urgente" };
  var ORDER_STATUS = { pendiente: "Pendiente", en_progreso: "En progreso", completada: "Completada" };
  var AVAIL = { disponible: "Disponible", parcial: "Parcial", no_disponible: "No disponible" };

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  function me() { return localStorage.getItem(NAME_KEY) || ""; }

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === "class") n.className = attrs[k];
      else if (k === "text") n.textContent = attrs[k];
      else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] != null && attrs[k] !== false) n.setAttribute(k, attrs[k]);
    }
    (children || []).forEach(function (c) { if (c != null) n.append(c); });
    return n;
  }

  // ---------- Fechas ----------
  function pad(n) { return String(n).padStart(2, "0"); }
  function todayISO() { var d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function parseDay(s) { var p = s.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function fmtDay(s) {
    var d = parseDay(s), t = parseDay(todayISO());
    var diff = Math.round((d - t) / 86400000);
    if (diff === 0) return "Hoy";
    if (diff === 1) return "Mañana";
    if (diff === -1) return "Ayer";
    var txt = d.toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long" });
    return txt.charAt(0).toUpperCase() + txt.slice(1);
  }
  function fmtDateTime(iso) {
    var d = new Date(iso);
    return d.toLocaleDateString("es", { weekday: "short", day: "numeric", month: "short" }) + " · " +
      d.toLocaleTimeString("es", { hour: "numeric", minute: "2-digit" });
  }
  function toLocalInput(iso) {
    var d = new Date(iso);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  function ago(iso) {
    var s = (Date.now() - new Date(iso)) / 1000;
    if (s < 60) return "ahora";
    if (s < 3600) return "hace " + Math.floor(s / 60) + " min";
    if (s < 86400) return "hace " + Math.floor(s / 3600) + " h";
    return new Date(iso).toLocaleDateString("es", { day: "numeric", month: "short" });
  }

  // ---------- API ----------
  function api(method, path, body) {
    return fetch("/api/" + path, {
      method: method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || "No se pudo completar la acción");
        return j;
      });
    });
  }

  function status(msg) { $("#status").textContent = msg || ""; }

  function load(resource) {
    return api("GET", resource).then(function (rows) {
      state.data[resource] = rows;
      render(resource);
    });
  }

  function loadAll() {
    status("Cargando…");
    return Promise.all(Object.keys(state.data).map(load))
      .then(function () { status(""); updatePeople(); })
      .catch(function (e) { status(navigator.onLine ? e.message : "Sin conexión. Revisa tu internet."); });
  }

  function updatePeople() {
    var set = {};
    if (me()) set[me()] = 1;
    state.data.orders.forEach(function (o) { if (o.assignee) set[o.assignee] = 1; if (o.createdBy) set[o.createdBy] = 1; });
    state.data.availability.forEach(function (a) { set[a.person] = 1; });
    var dl = $("#people");
    dl.replaceChildren.apply(dl, Object.keys(set).sort().map(function (p) { return el("option", { value: p }); }));
  }

  // ---------- Render ----------
  function render(resource) {
    ({ orders: renderOrders, availability: renderAvailability, meetings: renderMeetings, notices: renderNotices })[resource]();
  }

  function empty(text) { return el("li", { class: "empty", text: text }); }

  function itemProps(resource, row, cls) {
    return {
      class: "item " + (cls || ""), tabindex: "0", role: "button",
      onclick: function (e) { if (!e.target.closest("[data-quick]")) openForm(resource, row); },
      onkeydown: function (e) { if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); openForm(resource, row); } },
    };
  }

  // ---------- Google Calendar ----------
  function gcalStamp(d) { return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""); }
  function gcalLink(ev) {
    var q = "action=TEMPLATE&text=" + encodeURIComponent(ev.title) + "&dates=" + ev.dates;
    if (ev.details) q += "&details=" + encodeURIComponent(ev.details);
    if (ev.location) q += "&location=" + encodeURIComponent(ev.location);
    return el("a", {
      class: "gcal", href: "https://calendar.google.com/calendar/render?" + q,
      target: "_blank", rel: "noopener", "data-quick": "", text: "📅 Añadir a Google Calendar",
    });
  }
  function meetingCal(m) {
    var start = new Date(m.startsAt), end = new Date(start.getTime() + 3600 * 1000);
    var details = [m.attendees ? "Asistentes: " + m.attendees : "", m.notes].filter(Boolean).join("\n\n");
    return gcalLink({ title: m.title, dates: gcalStamp(start) + "/" + gcalStamp(end), details: details, location: m.location });
  }
  function orderCal(o) {
    var d = parseDay(o.dueDate), next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
    var ymd = function (x) { return x.getFullYear() + pad(x.getMonth() + 1) + pad(x.getDate()); };
    var details = ["Orden de trabajo", o.assignee ? "Asignada a: " + o.assignee : "", "Prioridad: " + PRIORITY[o.priority], o.description]
      .filter(Boolean).join("\n");
    return gcalLink({ title: "Orden: " + o.title, dates: ymd(d) + "/" + ymd(next), details: details, location: o.location });
  }

  function renderOrders() {
    var f = state.orderFilter, name = me().toLowerCase();
    var rows = state.data.orders.filter(function (o) {
      if (f === "abiertas") return o.status !== "completada";
      if (f === "completada") return o.status === "completada";
      if (f === "mias") return name && o.assignee.toLowerCase() === name && o.status !== "completada";
      return true;
    });
    var list = $("#orders-list"), today = todayISO();
    if (!rows.length) {
      list.replaceChildren(empty(f === "mias" && !name ? "Escribe tu nombre arriba para ver tus órdenes." :
        f === "completada" ? "Todavía no hay órdenes completadas." : "No hay órdenes. Toca + para crear una."));
      return;
    }
    list.replaceChildren.apply(list, rows.map(function (o) {
      var done = o.status === "completada";
      var late = !done && o.dueDate && o.dueDate < today;
      var meta = [
        el("span", { text: ORDER_STATUS[o.status] }),
        o.assignee ? el("span", { text: "👤 " + o.assignee }) : null,
        o.location ? el("span", { text: "📍 " + o.location }) : null,
        o.dueDate ? el("span", { class: late ? "late" : "", text: (late ? "⚠ Vencida: " : "⏰ ") + fmtDay(o.dueDate) }) : null,
      ];
      var quick = null;
      if (!done) {
        quick = el("div", { class: "quick" }, [
          o.status === "pendiente" ? el("button", { type: "button", "data-quick": "", text: "Empezar", onclick: function () { quickUpdate(o, { status: "en_progreso" }); } }) : null,
          el("button", { type: "button", "data-quick": "", text: "✓ Completar", onclick: function () { quickUpdate(o, { status: "completada" }); } }),
          o.dueDate ? orderCal(o) : null,
        ]);
      }
      return el("li", itemProps("orders", o, done ? "done" : ""), [
        el("div", { class: "item-head" }, [
          el("p", { class: "item-title", text: o.title }),
          el("span", { class: "badge p-" + o.priority, text: PRIORITY[o.priority] }),
        ]),
        o.description ? el("p", { class: "item-body", text: o.description }) : null,
        el("div", { class: "meta" }, meta),
        quick,
      ]);
    }));
  }

  function quickUpdate(row, patch) {
    api("PATCH", "orders/" + row.id, patch).then(function () { return load("orders"); }).catch(function (e) { status(e.message); });
  }

  function renderAvailability() {
    var box = $("#availability-list");
    var rows = state.data.availability.filter(function (a) { return a.day >= todayISO(); });
    if (!rows.length) {
      box.replaceChildren(el("ul", { class: "list" }, [empty("Nadie ha marcado disponibilidad. Toca + para marcar la tuya.")]));
      return;
    }
    var groups = {};
    rows.forEach(function (a) { (groups[a.day] = groups[a.day] || []).push(a); });
    box.replaceChildren.apply(box, Object.keys(groups).sort().map(function (day) {
      return el("div", { class: "day" }, [
        el("h3", { text: fmtDay(day) }),
        el("ul", { class: "list" }, groups[day].map(function (a) {
          var hours = a.startTime || a.endTime ? (a.startTime || "…") + " – " + (a.endTime || "…") : "";
          var sub = [AVAIL[a.status], hours, a.note].filter(Boolean).join(" · ");
          return el("li", itemProps("availability", a, "avail s-" + a.status), [
            el("span", { class: "dot", "aria-hidden": "true" }),
            el("div", {}, [el("div", { class: "name", text: a.person }), el("div", { class: "sub", text: sub })]),
          ]);
        })),
      ]);
    }));
  }

  function renderMeetings() {
    var now = Date.now(), upcoming = state.meetingFilter === "proximas";
    // Una reunión sigue en "próximas" hasta 2 h después de empezar.
    var rows = state.data.meetings.filter(function (m) {
      var t = new Date(m.startsAt).getTime() + 2 * 3600 * 1000;
      return upcoming ? t >= now : t < now;
    });
    if (!upcoming) rows.reverse();
    var list = $("#meetings-list");
    if (!rows.length) {
      list.replaceChildren(empty(upcoming ? "No hay reuniones programadas. Toca + para agendar una." : "No hay reuniones pasadas."));
      return;
    }
    list.replaceChildren.apply(list, rows.map(function (m) {
      return el("li", itemProps("meetings", m), [
        el("p", { class: "item-title", text: m.title }),
        el("div", { class: "meta" }, [
          el("span", { text: "🗓 " + fmtDateTime(m.startsAt) }),
          m.location ? el("span", { text: "📍 " + m.location }) : null,
          m.attendees ? el("span", { text: "👥 " + m.attendees }) : null,
        ]),
        m.notes ? el("p", { class: "item-body", text: m.notes }) : null,
        upcoming ? el("div", { class: "quick" }, [meetingCal(m)]) : null,
      ]);
    }));
  }

  function renderNotices() {
    var list = $("#notices-list"), rows = state.data.notices;
    if (!rows.length) { list.replaceChildren(empty("No hay avisos. Toca + para publicar uno.")); return; }
    list.replaceChildren.apply(list, rows.map(function (n) {
      return el("li", itemProps("notices", n, n.pinned ? "pinned" : ""), [
        el("div", { class: "item-head" }, [
          el("p", { class: "item-title", text: n.title }),
          n.pinned ? el("span", { class: "badge p-alta", text: "Fijado" }) : null,
        ]),
        n.body ? el("p", { class: "item-body", text: n.body }) : null,
        el("div", { class: "meta" }, [el("span", { text: (n.createdBy ? n.createdBy + " · " : "") + ago(n.createdAt) })]),
      ]);
    }));
  }

  // ---------- Formularios ----------
  function openForm(resource, row) {
    var dlg = $("#dlg-" + resource), form = $("form", dlg);
    state.editing = row || null;
    form.reset();
    $(".form-error", form).textContent = "";
    var h = $("h2", form);
    h.textContent = row ? h.dataset.titleEdit : h.dataset.titleNew;
    $("[data-delete]", form).hidden = !row;

    if (row) {
      $$("[name]", form).forEach(function (input) {
        var v = row[input.name];
        if (input.type === "checkbox") input.checked = !!v;
        else if (input.type === "radio") input.checked = input.value === v;
        else if (input.type === "datetime-local") input.value = v ? toLocalInput(v) : "";
        else input.value = v == null ? "" : v;
      });
    } else {
      if (resource === "orders") form.elements.status.value = "pendiente";
      if (resource === "availability") { form.elements.person.value = me(); form.elements.day.value = todayISO(); }
    }
    dlg.showModal();
  }

  function readForm(form) {
    var out = {};
    $$("[name]", form).forEach(function (input) {
      if (input.type === "radio") { if (input.checked) out[input.name] = input.value; return; }
      if (input.type === "checkbox") { out[input.name] = input.checked; return; }
      if (input.type === "datetime-local") { out[input.name] = input.value ? new Date(input.value).toISOString() : ""; return; }
      out[input.name] = input.value;
    });
    return out;
  }

  $$("dialog.sheet form[data-resource]").forEach(function (form) {
    var resource = form.dataset.resource, dlg = form.closest("dialog");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var body = readForm(form), row = state.editing;
      if (!row && resource !== "availability") body.createdBy = me();
      var btn = $("[type=submit]", form);
      btn.disabled = true;
      (row ? api("PATCH", resource + "/" + row.id, body) : api("POST", resource, body))
        .then(function () { dlg.close(); return load(resource); })
        .then(updatePeople)
        .catch(function (err) { $(".form-error", form).textContent = err.message; })
        .finally(function () { btn.disabled = false; });
    });
    $("[data-cancel]", form).addEventListener("click", function () { dlg.close(); });
    $("[data-delete]", form).addEventListener("click", function () {
      var row = state.editing;
      if (!row || !confirm("¿Eliminar esto? No se puede deshacer.")) return;
      api("DELETE", resource + "/" + row.id)
        .then(function () { dlg.close(); return load(resource); })
        .catch(function (err) { $(".form-error", form).textContent = err.message; });
    });
  });

  // Cerrar tocando el fondo
  $$("dialog.sheet").forEach(function (dlg) {
    dlg.addEventListener("click", function (e) { if (e.target === dlg && dlg.id !== "dlg-who") dlg.close(); });
  });

  // ---------- Nombre ----------
  function renderWho() { $("#who-btn").textContent = me() ? "👤 " + me() : "¿Quién eres?"; }
  $("#who-btn").addEventListener("click", function () {
    $("#who-form").elements.name.value = me();
    $("#dlg-who").showModal();
  });
  $("#who-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var v = e.target.elements.name.value.trim();
    if (!v) return;
    localStorage.setItem(NAME_KEY, v);
    $("#dlg-who").close();
    renderWho(); updatePeople(); renderOrders(); syncPush();
  });
  $("#dlg-who").addEventListener("cancel", function (e) { if (!me()) e.preventDefault(); });

  // ---------- Notificaciones push ----------
  var pushBtn = $("#push-btn");
  var pushSupported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  function b64ToBytes(b64) {
    var s = atob((b64 + "===".slice((b64.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function currentSub() {
    if (!pushSupported) return Promise.resolve(null);
    return navigator.serviceWorker.ready.then(function (r) { return r.pushManager.getSubscription(); });
  }
  function renderPush(sub) {
    var on = !!sub && Notification.permission === "granted";
    pushBtn.textContent = on ? "🔔" : "🔕";
    pushBtn.classList.toggle("on", on);
    pushBtn.setAttribute("aria-pressed", on ? "true" : "false");
    pushBtn.title = on ? "Avisos de órdenes nuevas: activados" : "Activar avisos de órdenes nuevas";
  }
  function sendSub(sub) { return api("POST", "push", { subscription: sub.toJSON(), person: me() }); }
  function enablePush() {
    return Notification.requestPermission().then(function (perm) {
      if (perm !== "granted") throw new Error("Permiso denegado. Actívalo en los ajustes del teléfono para esta app.");
      return Promise.all([api("GET", "push"), navigator.serviceWorker.ready]);
    }).then(function (res) {
      var key = res[0].publicKey, reg = res[1];
      return reg.pushManager.getSubscription().then(function (old) {
        return old || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
      });
    }).then(function (sub) { return sendSub(sub).then(function () { return sub; }); });
  }
  pushBtn.addEventListener("click", function () {
    if (!pushSupported) {
      alert(/iphone|ipad|ipod/i.test(navigator.userAgent)
        ? "En iPhone, primero instala la app: en Safari toca compartir → «Agregar a inicio». Luego ábrela desde el ícono y toca 🔕 para activar los avisos."
        : "Este navegador no permite notificaciones. Prueba con Chrome.");
      return;
    }
    pushBtn.disabled = true;
    currentSub().then(function (sub) {
      if (sub && Notification.permission === "granted") {
        if (!confirm("¿Desactivar los avisos de órdenes nuevas en este teléfono?")) return sub;
        return api("DELETE", "push", { endpoint: sub.endpoint }).catch(function () {})
          .then(function () { return sub.unsubscribe(); }).then(function () { return null; });
      }
      return enablePush().then(function (s) {
        status("Listo: recibirás un aviso cada vez que alguien cree una orden.");
        setTimeout(function () { status(""); }, 4000);
        return s;
      });
    }).then(renderPush, function (e) { status(e.message); currentSub().then(renderPush); })
      .finally(function () { pushBtn.disabled = false; });
  });
  // Mantiene el nombre de la suscripción al día (para no avisarte de tus propias órdenes).
  function syncPush() { currentSub().then(function (sub) { renderPush(sub); if (sub && Notification.permission === "granted") sendSub(sub).catch(function () {}); }); }

  // ---------- Navegación ----------
  function setTab(tab) {
    state.tab = tab;
    $$(".tab").forEach(function (b) { b.classList.toggle("on", b.dataset.tab === tab); b.setAttribute("aria-current", b.dataset.tab === tab ? "page" : "false"); });
    $$(".view").forEach(function (v) { v.hidden = v.dataset.view !== tab; });
    $("#view-title").textContent = TITLES[tab];
    $("#fab").setAttribute("aria-label", { orders: "Nueva orden", availability: "Marcar disponibilidad", meetings: "Nueva reunión", notices: "Nuevo aviso" }[tab]);
    history.replaceState(null, "", "#" + tab);
    window.scrollTo(0, 0);
  }
  $$(".tab").forEach(function (b) { b.addEventListener("click", function () { setTab(b.dataset.tab); }); });
  $("#fab").addEventListener("click", function () { openForm(state.tab, null); });

  $$("[data-filter]").forEach(function (b) {
    b.addEventListener("click", function () {
      state.orderFilter = b.dataset.filter;
      $$("[data-filter]").forEach(function (x) { x.classList.toggle("on", x === b); });
      renderOrders();
    });
  });
  $$("[data-mfilter]").forEach(function (b) {
    b.addEventListener("click", function () {
      state.meetingFilter = b.dataset.mfilter;
      $$("[data-mfilter]").forEach(function (x) { x.classList.toggle("on", x === b); });
      renderMeetings();
    });
  });

  // Refrescar al volver a la app
  document.addEventListener("visibilitychange", function () { if (!document.hidden) loadAll(); });

  // ---------- Instalación ----------
  var standalone = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  var ua = navigator.userAgent || "";
  var isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  var isAndroid = /Android/.test(ua);
  if (!standalone && (isIOS || isAndroid)) {
    $("#install-card").hidden = false;
    $("#install-ios").hidden = !isIOS;
    $("#install-android").hidden = !isAndroid;
  }
  var deferred = null, ibtn = $("#install-btn");
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault(); deferred = e;
    $("#install-card").hidden = false; ibtn.hidden = false;
  });
  ibtn.addEventListener("click", function () {
    if (!deferred) return;
    deferred.prompt();
    deferred.userChoice.finally(function () { deferred = null; ibtn.hidden = true; });
  });
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").then(syncPush).catch(function () {});
  else renderPush(null);

  // ---------- Inicio ----------
  var start = (location.hash || "").slice(1);
  setTab(TITLES[start] ? start : "orders");
  renderWho();
  loadAll();
  if (!me()) $("#dlg-who").showModal();
})();
