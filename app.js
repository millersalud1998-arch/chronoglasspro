const STATUS_META = {
  online: { label: "En línea", dot: "bg-emerald-400" },
  busy:   { label: "Ocupado",  dot: "bg-rose-500" },
  idle:   { label: "Inactivo", dot: "bg-amber-400" }
};

const state = {
  currency: "PLN",
  timezone: "auto",
  year: 2026,
  month: 11,
  selectedDay: "2026-12-20",
  userStatus: localStorage.getItem("cg_status") || "online",
  activeChatRoom: "public",
  activeChatTitle: "🌐 Chat Público",
  deferredPrompt: null,
  entries: JSON.parse(localStorage.getItem("cg_entries") || "{}"),
  notes: JSON.parse(localStorage.getItem("cg_notes") || "[]"),
  alarms: JSON.parse(localStorage.getItem("cg_alarms") || "[]"),
  feedback: JSON.parse(localStorage.getItem("cg_feedback") || "[]"),
  chatMessages: JSON.parse(localStorage.getItem("cg_chat") || '{"public":[]}'),
  directory: [
    { id: "u1", name: "Fari", status: "online" },
    { id: "u2", name: "Soporte ChronoGlass Pro", status: "busy" },
    { id: "u3", name: "Turno Noche", status: "idle" }
  ]
};

const CURRENCY_SYMBOL = { PLN: "zł", EUR: "€", USD: "$" };

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  state.deferredPrompt = e;
});

function replayHeroIntro(selector = ".hero-fx-container", activeClass = "is-animating") {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  document.querySelectorAll(selector).forEach((el) => {
    el.classList.remove(activeClass);
    void el.offsetWidth;
    el.classList.add(activeClass);
  });
}

function triggerInstall() {
  if (state.deferredPrompt) {
    state.deferredPrompt.prompt();
    state.deferredPrompt = null;
  } else {
    showToast("Usa el menú del navegador para instalar ChronoGlass Pro.");
  }
}

function socialLogin(provider) {
  enterDashboard(`Usuario ${provider}`, `OAuth ${provider}`);
  showToast(`Conectado con ${provider}`);
}

function handleCleanLogin(e) {
  e.preventDefault();
  const email = document.getElementById("login-email")?.value || "Usuario";
  enterDashboard(email, "Sesión persistente");
  showToast("Sesión iniciada");
}

function enterDashboard(username, provider) {
  document.getElementById("auth-screen")?.classList.add("hidden");
  document.getElementById("app-screen")?.classList.remove("hidden");
  document.getElementById("header-username").textContent = username;
  document.getElementById("header-provider").textContent = provider;
  setMyStatus(state.userStatus);
  switchTab("calendar");
  renderCalendar();
  selectDay(state.selectedDay);
  updateKPIs();
  renderNotes();
  renderAlarms();
  renderFeedback();
  renderChatMessages();
  replayHeroIntro();
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

function logout() {
  document.getElementById("app-screen")?.classList.add("hidden");
  document.getElementById("auth-screen")?.classList.remove("hidden");
  replayHeroIntro();
}

function setMyStatus(status) {
  state.userStatus = STATUS_META[status] ? status : "online";
  localStorage.setItem("cg_status", state.userStatus);
  const sel = document.getElementById("my-status-select");
  const dot = document.getElementById("header-status-dot");
  if (sel) sel.value = state.userStatus;
  if (dot) dot.className = `absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-slate-950 ${STATUS_META[state.userStatus].dot}`;
}

function switchTab(tab) {
  ["calendar", "chat", "notes", "alarms", "feedback"].forEach((v) => {
    const el = document.getElementById(`view-${v}`);
    if (!el) return;
    const active = v === tab;
    el.classList.toggle("hidden", !active);
    el.classList.toggle("grid", active);
  });
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.classList.toggle("active-tab", btn.dataset.tab === tab);
  });
  replayHeroIntro();
}

function setCurrency(curr) {
  state.currency = curr;
  const sym = CURRENCY_SYMBOL[curr] || "zł";
  document.querySelectorAll(".active-curr-symbol").forEach((el) => (el.textContent = sym));
  updateKPIs();
  updateLivePreview();
}

function setManualTimezone(tz) { state.timezone = tz; }

function updateClock() {
  const el = document.getElementById("live-country-clock");
  if (!el) return;
  const opts = state.timezone === "auto" ? {} : { timeZone: state.timezone };
  el.textContent = new Date().toLocaleTimeString("en-US", { hour12: true, ...opts });
}

function changeMonth(delta) {
  state.month += delta;
  if (state.month < 0) { state.month = 11; state.year -= 1; }
  if (state.month > 11) { state.month = 0; state.year += 1; }
  renderCalendar();
  updateKPIs();
}

function renderCalendar() {
  const titleEl = document.getElementById("calendar-month-title");
  const gridEl = document.getElementById("calendar-grid");
  const headerEl = document.getElementById("weekdays-header");
  if (!titleEl || !gridEl || !headerEl) return;

  const dateObj = new Date(state.year, state.month, 1);
  titleEl.textContent = dateObj.toLocaleDateString("es-ES", { month: "long", year: "numeric" });
  headerEl.innerHTML = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map((d) => `<div>${d}</div>`).join("");

  const firstDay = (dateObj.getDay() + 6) % 7;
  const daysInMonth = new Date(state.year, state.month + 1, 0).getDate();
  const cells = [];

  for (let i = 0; i < firstDay; i++) cells.push(`<div></div>`);
  for (let d = 1; d <= daysInMonth; d++) {
    const key = `${state.year}-${String(state.month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const entry = state.entries[key];
    const active = key === state.selectedDay ? "border-cyan-400 bg-cyan-500/15" : "border-white/10 glass-panel-soft";
    cells.push(`
      <button type="button" onclick="selectDay('${key}')" class="cal-day border ${active}">
        <span class="font-bold text-white">${d}</span>
        <span class="text-[10px] ${entry?.isPayday ? "text-amber-300" : "text-emerald-300"}">${entry ? (entry.isPayday ? "PAGO" : `${entry.hours}h`) : ""}</span>
      </button>
    `);
  }
  gridEl.innerHTML = cells.join("");
}

function selectDay(key) {
  state.selectedDay = key;
  document.getElementById("selected-date-label").textContent = key;
  const entry = state.entries[key] || {};
  document.getElementById("entry-start-time").value = entry.start || "";
  document.getElementById("entry-start-period").value = entry.startPeriod || "AM";
  document.getElementById("entry-end-time").value = entry.end || "";
  document.getElementById("entry-end-period").value = entry.endPeriod || "PM";
  document.getElementById("entry-hours").value = entry.hours || "";
  document.getElementById("entry-rate").value = entry.rate || "";
  document.getElementById("entry-payday").checked = Boolean(entry.isPayday);
  document.getElementById("entry-note").value = entry.note || "";
  updateLivePreview();
  renderCalendar();
}

function toMinutes12h(timeStr, period) {
  if (!timeStr) return 0;
  let [h, m] = timeStr.split(":").map(Number);
  h = h % 12;
  if (period === "PM") h += 12;
  return h * 60 + m;
}

function calculateHoursFromRange() {
  const start = document.getElementById("entry-start-time")?.value;
  const end = document.getElementById("entry-end-time")?.value;
  const sp = document.getElementById("entry-start-period")?.value || "AM";
  const ep = document.getElementById("entry-end-period")?.value || "PM";
  const hoursInput = document.getElementById("entry-hours");
  if (!start || !end || !hoursInput) return;
  let diff = toMinutes12h(end, ep) - toMinutes12h(start, sp);
  if (diff < 0) diff += 1440;
  hoursInput.value = (diff / 60).toFixed(2);
  updateLivePreview();
}

function updateLivePreview() {
  const isPayday = document.getElementById("entry-payday")?.checked;
  const h = parseFloat(document.getElementById("entry-hours")?.value) || 0;
  const r = parseFloat(document.getElementById("entry-rate")?.value) || 0;
  const sym = CURRENCY_SYMBOL[state.currency] || "zł";
  const txt = isPayday ? "Día pago (excluido)" : `${(h * r).toFixed(2)} ${sym}`;
  document.getElementById("live-day-total").textContent = txt;
  document.getElementById("day-earned-pill").textContent = txt;
}

function saveDayEntry(e) {
  e.preventDefault();
  const key = state.selectedDay;
  state.entries[key] = {
    start: document.getElementById("entry-start-time").value,
    startPeriod: document.getElementById("entry-start-period").value,
    end: document.getElementById("entry-end-time").value,
    endPeriod: document.getElementById("entry-end-period").value,
    hours: parseFloat(document.getElementById("entry-hours").value) || 0,
    rate: parseFloat(document.getElementById("entry-rate").value) || 0,
    isPayday: document.getElementById("entry-payday").checked,
    note: document.getElementById("entry-note").value
  };
  localStorage.setItem("cg_entries", JSON.stringify(state.entries));
  renderCalendar();
  updateKPIs();
  showToast("Día guardado");
}

function deleteDayEntry() {
  delete state.entries[state.selectedDay];
  localStorage.setItem("cg_entries", JSON.stringify(state.entries));
  selectDay(state.selectedDay);
  updateKPIs();
  showToast("Registro eliminado");
}

function updateKPIs() {
  const prefix = `${state.year}-${String(state.month + 1).padStart(2, "0")}-`;
  const sym = CURRENCY_SYMBOL[state.currency] || "zł";
  let hours = 0, total = 0, count = 0;
  Object.entries(state.entries).forEach(([k, v]) => {
    if (k.startsWith(prefix) && !v.isPayday) {
      hours += v.hours || 0;
      total += (v.hours || 0) * (v.rate || 0);
      count += 1;
    }
  });
  const avg = hours > 0 ? total / hours : 0;
  document.getElementById("kpi-total-hours").textContent = `${hours.toFixed(2)} h`;
  document.getElementById("kpi-days-count").textContent = `${count} días computables`;
  document.getElementById("kpi-total-earnings").textContent = `${total.toFixed(2)} ${sym}`;
  document.getElementById("kpi-avg-rate").textContent = `${avg.toFixed(2)} ${sym}`;
}

function searchChatUsers(query) {
  const q = query.trim().toLowerCase();
  const box = document.getElementById("chat-user-results");
  if (!box) return;
  const list = state.directory.filter((u) => !q || u.name.toLowerCase().includes(q));
  box.innerHTML = list.map((u) => {
    const meta = STATUS_META[u.status] || STATUS_META.idle;
    return `
      <button type="button" onclick="selectChatRoom('dm-${u.id}', '💬 ${u.name}')" class="glass-btn w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs cursor-pointer">
        <span>${u.name}</span>
        <span class="w-2.5 h-2.5 rounded-full ${meta.dot}" title="${meta.label}"></span>
      </button>
    `;
  }).join("");
}

function selectChatRoom(roomId, title) {
  state.activeChatRoom = roomId;
  state.activeChatTitle = title;
  document.getElementById("chat-room-header").textContent = title;
  renderChatMessages();
}

function sendChatMessage(e) {
  e.preventDefault();
  const input = document.getElementById("chat-input");
  const text = input?.value.trim();
  if (!text) return;
  const room = state.activeChatRoom;
  if (!state.chatMessages[room]) state.chatMessages[room] = [];
  state.chatMessages[room].push({ text, status: state.userStatus, at: new Date().toLocaleTimeString("en-US", { hour12: true }) });
  localStorage.setItem("cg_chat", JSON.stringify(state.chatMessages));
  input.value = "";
  renderChatMessages();
}

function renderChatMessages() {
  const box = document.getElementById("chat-messages");
  if (!box) return;
  const msgs = state.chatMessages[state.activeChatRoom] || [];
  box.innerHTML = msgs.map((m) => `
    <div class="glass-panel-soft rounded-xl px-3 py-2 text-xs">
      <div class="flex items-center justify-between text-slate-400 mb-0.5">
        <span>${STATUS_META[m.status]?.label || "En línea"}</span>
        <span>${m.at}</span>
      </div>
      <div class="text-white">${m.text}</div>
    </div>
  `).join("") || `<p class="text-xs text-slate-400">Sin mensajes en esta sala.</p>`;
}

function saveNote(e) {
  e.preventDefault();
  state.notes.unshift({ title: document.getElementById("note-title").value, content: document.getElementById("note-content").value });
  localStorage.setItem("cg_notes", JSON.stringify(state.notes));
  e.target.reset();
  renderNotes();
}

function renderNotes() {
  const el = document.getElementById("notes-list");
  if (!el) return;
  el.innerHTML = state.notes.map((n) => `<div class="glass-panel-soft rounded-2xl p-3.5"><div class="font-bold text-sm text-white">${n.title}</div><p class="text-xs text-slate-300 mt-1">${n.content}</p></div>`).join("");
}

function addAlarm(e) {
  e.preventDefault();
  state.alarms.push({ time: document.getElementById("alarm-time").value, label: document.getElementById("alarm-label").value || "Turno" });
  localStorage.setItem("cg_alarms", JSON.stringify(state.alarms));
  e.target.reset();
  renderAlarms();
}

function renderAlarms() {
  const el = document.getElementById("alarms-list");
  if (!el) return;
  el.innerHTML = state.alarms.map((a) => `<div class="glass-panel-soft rounded-xl px-3.5 py-2 flex justify-between text-xs"><span class="font-mono text-amber-300">${a.time}</span><span>${a.label}</span></div>`).join("");
}

function submitFeedback(e) {
  e.preventDefault();
  state.feedback.unshift({ text: document.getElementById("feedback-text").value });
  localStorage.setItem("cg_feedback", JSON.stringify(state.feedback));
  e.target.reset();
  renderFeedback();
}

function renderFeedback() {
  const el = document.getElementById("feedback-list");
  if (!el) return;
  el.innerHTML = state.feedback.map((f) => `<div class="glass-panel-soft rounded-xl p-3 text-xs">${f.text}</div>`).join("");
}

function openDownloadCenter() { document.getElementById("download-modal")?.classList.remove("hidden"); }
function closeDownloadCenter() { document.getElementById("download-modal")?.classList.add("hidden"); }
function exportMonthReport() { showToast("CSV listo"); }
function exportMonthAsPNG() { showToast("PNG listo"); }
function exportMonthAsPDF() { showToast("PDF listo"); }

function showToast(msg) {
  const c = document.getElementById("toast-container");
  if (!c) return;
  const d = document.createElement("div");
  d.className = "glass-panel rounded-xl px-4 py-2.5 text-xs text-cyan-200 border border-cyan-400/30";
  d.textContent = msg;
  c.appendChild(d);
  setTimeout(() => d.remove(), 3000);
}

setInterval(updateClock, 1000);
document.addEventListener("DOMContentLoaded", () => {
  updateClock();
  searchChatUsers("");
  const savedLang = localStorage.getItem("chronoglass_lang") || "es";
  if (typeof changeLanguage === "function") changeLanguage(savedLang);
  if (window.lucide?.createIcons) window.lucide.createIcons();
});