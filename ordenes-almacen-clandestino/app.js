(function () {
  "use strict";

  var OLD_NAME_KEY = "almacen.name"; // nombre guardado antes de que existieran los PIN
  var state = {
    tab: "orders",
    data: { orders: [], availability: [], meetings: [], notices: [] },
    orderFilter: "abiertas",
    meetingFilter: "proximas",
    editing: null,
    me: "",
    people: [],
  };
  var TITLES = { orders: "Órdenes de trabajo", availability: "Disponibilidad", meetings: "Reuniones", notices: "Avisos" };
  var PRIORITY = { baja: "Baja", normal: "Normal", alta: "Alta", urgente: "Urgente" };
  var ORDER_STATUS = { pendiente: "No iniciada", en_progreso: "En proceso", completada: "Completada" };
  var AVAIL = { disponible: "Disponible", parcial: "Parcial", no_disponible: "No disponible" };

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  function me() { return state.me; }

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
        if (r.status === 401 && j.login) showLogin();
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

  function loadPeople() { return api("GET", "people").then(function (p) { state.people = p; }); }

  function loadAll() {
    if (!me()) return Promise.resolve();
    status("Cargando…");
    return Promise.all(Object.keys(state.data).map(load).concat(loadPeople()))
      .then(function () { status(""); updatePeople(); })
      .catch(function (e) { status(navigator.onLine ? e.message : "Sin conexión. Revisa tu internet."); });
  }

  function updatePeople() {
    var set = {};
    state.people.forEach(function (p) { set[p] = 1; });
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

  // ---------- Línea de avance ----------
  function progressLine(o) {
    var keys = Object.keys(ORDER_STATUS), at = keys.indexOf(o.status);
    return el("ol", { class: "progress at-" + o.status, "aria-label": "Avance: " + ORDER_STATUS[o.status] }, keys.map(function (k, i) {
      return el("li", { class: i < at ? "past" : i === at ? "now" : "", "aria-current": i === at ? "step" : null }, [
        el("span", { class: "step-dot", "aria-hidden": "true", text: i < at || o.status === "completada" ? "✓" : "" }),
        el("span", { text: ORDER_STATUS[k] }),
      ]);
    }));
  }
  function progressButtons(o) {
    if (!o.canProgress) return [];
    var b = function (text, to) {
      return el("button", { type: "button", "data-quick": "", text: text, onclick: function (e) { e.currentTarget.disabled = true; quickUpdate(o, { status: to }); } });
    };
    if (o.status === "pendiente") return [b("▶ Empezar", "en_progreso"), b("✓ Completar", "completada")];
    if (o.status === "en_progreso") return [b("✓ Completar", "completada"), b("↩ No iniciada", "pendiente")];
    return [b("↩ Reabrir", "en_progreso")];
  }

  function renderOrders() {
    var f = state.orderFilter;
    var rows = state.data.orders.filter(function (o) {
      if (f === "abiertas") return o.status !== "completada";
      if (f === "completada") return o.status === "completada";
      if (f === "mias") return o.mine && o.status !== "completada";
      return true;
    });
    var list = $("#orders-list"), today = todayISO();
    if (!rows.length) {
      list.replaceChildren(empty(f === "mias" ? "No tienes órdenes asignadas abiertas." :
        f === "completada" ? "Todavía no hay órdenes completadas." : "No hay órdenes. Toca + para crear una."));
      return;
    }
    list.replaceChildren.apply(list, rows.map(function (o) {
      var done = o.status === "completada";
      var late = !done && o.dueDate && o.dueDate < today;
      var meta = [
        o.createdBy ? el("span", { text: "✍ De: " + o.createdBy }) : null,
        el("span", { text: "👤 " + (o.assignee ? "Para: " + o.assignee : "Sin asignar") }),
        o.location ? el("span", { text: "📍 " + o.location }) : null,
        o.dueDate ? el("span", { class: late ? "late" : "", text: (late ? "⚠ Vencida: " : "⏰ ") + fmtDay(o.dueDate) }) : null,
      ];
      var actions = progressButtons(o);
      if (!done && o.dueDate) actions.push(orderCal(o));
      var cls = done ? "done" : "";
      return el("li", o.canEdit ? itemProps("orders", o, cls) : { class: "item locked " + cls }, [
        el("div", { class: "item-head" }, [
          el("p", { class: "item-title", text: o.title }),
          el("span", { class: "badge p-" + o.priority, text: PRIORITY[o.priority] }),
        ]),
        o.description ? el("p", { class: "item-body", text: o.description }) : null,
        el("div", { class: "meta" }, meta),
        progressLine(o),
        o.assigneeKnown || done ? null : el("p", { class: "note", text: "⚠ Nadie ha entrado a la app con el nombre «" + o.assignee + "». Hasta que lo haga, no se puede marcar el avance." }),
        actions.length ? el("div", { class: "quick" }, actions) : null,
        o.canEdit ? null : el("p", { class: "note", text: "🔒 Solo " + o.createdBy + " puede editar esta orden" }),
      ]);
    }));
  }

  function quickUpdate(row, patch) {
    api("PATCH", "orders/" + row.id, patch).then(function () { return load("orders"); }).catch(function (e) { renderOrders(); status(e.message); });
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
    dlg.addEventListener("click", function (e) { if (e.target === dlg && dlg.id !== "dlg-login") dlg.close(); });
  });

  // ---------- Cuenta: nombre y PIN ----------
  var loginDlg = $("#dlg-login"), loginForm = $("#login-form");
  function renderWho() { $("#who-btn").textContent = me() ? "👤 " + me() : "Entrar"; }
  function renderLoginMode() {
    var isNew = loginForm.elements.mode.value === "register";
    $("#pin2-row").hidden = !isNew;
    loginForm.elements.pin2.required = isNew;
    loginForm.elements.pin.autocomplete = isNew ? "new-password" : "current-password";
    $("#login-hint").textContent = isNew
      ? "Escribe tu nombre y crea un PIN. Cada nombre solo lo puede usar una persona. No olvides tu PIN."
      : "Escribe el mismo nombre con el que creaste tu PIN.";
    $(".form-error", loginForm).textContent = "";
  }
  function showLogin() {
    var last = me();
    state.me = "";
    Object.keys(state.data).forEach(function (k) { state.data[k] = []; render(k); });
    renderWho();
    if (loginDlg.open) return;
    $$("dialog[open]").forEach(function (d) { d.close(); });
    loginForm.reset();
    if (last) loginForm.elements.mode.value = "login";
    loginForm.elements.name.value = last || localStorage.getItem(OLD_NAME_KEY) || "";
    renderLoginMode();
    loginDlg.showModal();
  }
  function enter(name) {
    state.me = name;
    localStorage.removeItem(OLD_NAME_KEY);
    renderWho(); syncPush();
    return loadAll();
  }
  $$("[name=mode]", loginForm).forEach(function (r) { r.addEventListener("change", renderLoginMode); });
  loginForm.addEventListener("submit", function (e) {
    e.preventDefault();
    var f = loginForm.elements, mode = f.mode.value, err = $(".form-error", loginForm), btn = $("[type=submit]", loginForm);
    if (mode === "register" && f.pin.value !== f.pin2.value) { err.textContent = "Los dos PIN no son iguales"; return; }
    err.textContent = "";
    btn.disabled = true;
    api("POST", "auth", { mode: mode, name: f.name.value, pin: f.pin.value })
      .then(function (r) { state.me = r.name; loginDlg.close(); loginForm.reset(); enter(r.name); })
      .catch(function (x) { err.textContent = x.message; })
      .finally(function () { btn.disabled = false; });
  });
  loginDlg.addEventListener("cancel", function (e) { e.preventDefault(); });
  // Algunos navegadores cierran el diálogo aunque se cancele; sin sesión, se vuelve a abrir.
  loginDlg.addEventListener("close", function () { setTimeout(function () { if (!me()) showLogin(); }, 0); });

  $("#who-btn").addEventListener("click", function () {
    if (!me()) return showLogin();
    $("#who-name").textContent = me();
    $("#dlg-who .form-error").textContent = "";
    $("#dlg-who").showModal();
  });
  $("#logout-btn").addEventListener("click", function () {
    // Este teléfono deja de recibir avisos hasta que alguien vuelva a entrar.
    currentSub().then(function (sub) { return sub && api("DELETE", "push", { endpoint: sub.endpoint }); }).catch(function () {})
      .then(function () { return api("DELETE", "auth"); })
      .then(showLogin)
      .catch(function (e) { $("#dlg-who .form-error").textContent = e.message; });
  });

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
    return navigator.serviceWorker.getRegistration().then(function (r) { return r ? r.pushManager.getSubscription() : null; });
  }
  function renderPush(sub) {
    var on = !!sub && Notification.permission === "granted";
    pushBtn.textContent = on ? "🔔" : "🔕";
    pushBtn.classList.toggle("on", on);
    pushBtn.setAttribute("aria-pressed", on ? "true" : "false");
    pushBtn.title = on ? "Avisos de órdenes nuevas: activados" : "Activar avisos de órdenes nuevas";
  }
  function sendSub(sub) { return api("POST", "push", { subscription: sub.toJSON() }); }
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
  function syncPush() { if (me()) currentSub().then(function (sub) { renderPush(sub); if (sub && Notification.permission === "granted") sendSub(sub).catch(function () {}); }); }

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
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(function () {});
  else renderPush(null);

  // ---------- Inicio ----------
  var start = (location.hash || "").slice(1);
  setTab(TITLES[start] ? start : "orders");
  renderWho();
  status("Cargando…");
  api("GET", "auth").then(function (r) {
    status("");
    if (r.name) enter(r.name); else showLogin();
  }).catch(function (e) { status(navigator.onLine ? e.message : "Sin conexión. Revisa tu internet."); });
})();
