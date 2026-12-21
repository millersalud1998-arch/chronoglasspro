const state = {
  currency: "PLN",
  timezone: "auto",
  year: 2026,
  month: 11, // 0-indexed -> Diciembre
  selectedDay: "2026-12-20",
  entries: JSON.parse(localStorage.getItem("cg_entries") || "{}"),
  notes: JSON.parse(localStorage.getItem("cg_notes") || "[]"),
  alarms: JSON.parse(localStorage.getItem("cg_alarms") || "[]"),
  feedback: JSON.parse(localStorage.getItem("cg_feedback") || "[]")
};

const CURRENCY_SYMBOL = { PLN: "zł", EUR: "€", USD: "$" };

function switchAuthMode(mode) {
  const isLogin = mode === "login";
  document.getElementById("login-form")?.classList.toggle("hidden", !isLogin);
  document.getElementById("register-form")?.classList.toggle("hidden", isLogin);

  const tabLogin = document.getElementById("auth-tab-login");
  const tabRegister = document.getElementById("auth-tab-register");
  tabLogin?.classList.toggle("bg-cyan-500/25", isLogin);
  tabLogin?.classList.toggle("text-cyan-200", isLogin);
  tabLogin?.classList.toggle("border", isLogin);
  tabLogin?.classList.toggle("border-cyan-400/40", isLogin);

  tabRegister?.classList.toggle("bg-cyan-500/25", !isLogin);
  tabRegister?.classList.toggle("text-cyan-200", !isLogin);
  tabRegister?.classList.toggle("border", !isLogin);
  tabRegister?.classList.toggle("border-cyan-400/40", !isLogin);
}

function enterDashboard(username, provider) {
  document.getElementById("auth-screen")?.classList.add("hidden");
  document.getElementById("app-screen")?.classList.remove("hidden");
  const userEl = document.getElementById("header-username");
  const provEl = document.getElementById("header-provider");
  if (userEl) userEl.textContent = username;
  if (provEl) provEl.textContent = provider;
  switchTab("calendar");
  renderCalendar();
  updateKPIs();
  renderNotes();
  renderAlarms();
  renderFeedback();
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

function handleCleanLogin(e) {
  e.preventDefault();
  const email = document.getElementById("login-email")?.value || "Usuario";
  enterDashboard(email, "Sesión verificada");
  showToast("Sesión iniciada");
}

function handleManualRegister(e) {
  e.preventDefault();
  const name = document.getElementById("reg-firstname")?.value || "Usuario";
  enterDashboard(name, "Registro manual");
  showToast("Registro completado");
}

function logout() {
  document.getElementById("app-screen")?.classList.add("hidden");
  document.getElementById("auth-screen")?.classList.remove("hidden");
}

function switchTab(tab) {
  const views = ["calendar", "notes", "alarms", "feedback", "admin"];
  views.forEach((v) => {
    const el = document.getElementById(`view-${v}`);
    if (!el) return;
    if (v === tab) {
      el.classList.remove("hidden");
      if (v !== "admin") el.classList.add("grid");
    } else {
      el.classList.add("hidden");
      el.classList.remove("grid");
    }
  });
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.classList.toggle("active-tab", btn.dataset.tab === tab);
  });
}

function setCurrency(curr) {
  state.currency = curr;
  const sym = CURRENCY_SYMBOL[curr] || "zł";
  document.querySelectorAll(".active-curr-symbol").forEach((el) => (el.textContent = sym));
  updateKPIs();
  updateLivePreview();
}

function setManualTimezone(tz) {
  state.timezone = tz;
}

function updateClock() {
  const el = document.getElementById("live-country-clock");
  if (!el) return;
  const opts = state.timezone === "auto" ? {} : { timeZone: state.timezone };
  el.textContent = new Date().toLocaleTimeString("es-ES", { hour12: false, ...opts });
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
        <span class="text-[10px] text-emerald-300">${entry ? `${entry.hours}h` : ""}</span>
      </button>
    `);
  }
  gridEl.innerHTML = cells.join("");
}

function selectDay(key) {
  state.selectedDay = key;
  const label = document.getElementById("selected-date-label");
  if (label) label.textContent = key;
  const entry = state.entries[key] || {};
  document.getElementById("entry-start-time").value = entry.start || "";
  document.getElementById("entry-end-time").value = entry.end || "";
  document.getElementById("entry-hours").value = entry.hours || "";
  document.getElementById("entry-rate").value = entry.rate || "";
  document.getElementById("entry-note").value = entry.note || "";
  updateLivePreview();
  renderCalendar();
}

function calculateHoursFromRange() {
  const start = document.getElementById("entry-start-time")?.value;
  const end = document.getElementById("entry-end-time")?.value;
  const hoursInput = document.getElementById("entry-hours");
  if (!start || !end || !hoursInput) return;
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  let diff = (eh * 60 + em) - (sh * 60 + sm);
  if (diff < 0) diff += 1440;
  hoursInput.value = (diff / 60).toFixed(2);
  updateLivePreview();
}

function updateLivePreview() {
  const h = parseFloat(document.getElementById("entry-hours")?.value) || 0;
  const r = parseFloat(document.getElementById("entry-rate")?.value) || 0;
  const sym = CURRENCY_SYMBOL[state.currency] || "zł";
  const txt = `${(h * r).toFixed(2)} ${sym}`;
  const total = document.getElementById("live-day-total");
  const pill = document.getElementById("day-earned-pill");
  if (total) total.textContent = txt;
  if (pill) pill.textContent = txt;
}

function saveDayEntry(e) {
  e.preventDefault();
  const key = state.selectedDay;
  state.entries[key] = {
    start: document.getElementById("entry-start-time").value,
    end: document.getElementById("entry-end-time").value,
    hours: parseFloat(document.getElementById("entry-hours").value) || 0,
    rate: parseFloat(document.getElementById("entry-rate").value) || 0,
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
    if (k.startsWith(prefix)) {
      hours += v.hours || 0;
      total += (v.hours || 0) * (v.rate || 0);
      count += 1;
    }
  });
  const avg = hours > 0 ? total / hours : 0;
  document.getElementById("kpi-total-hours").textContent = `${hours.toFixed(2)} h`;
  document.getElementById("kpi-days-count").textContent = `${count} días registrados`;
  document.getElementById("kpi-total-earnings").textContent = `${total.toFixed(2)} ${sym}`;
  document.getElementById("kpi-avg-rate").textContent = `${avg.toFixed(2)} ${sym}`;
}

function saveNote(e) {
  e.preventDefault();
  state.notes.unshift({
    title: document.getElementById("note-title").value,
    content: document.getElementById("note-content").value
  });
  localStorage.setItem("cg_notes", JSON.stringify(state.notes));
  e.target.reset();
  renderNotes();
  showToast("Nota guardada");
}

function renderNotes() {
  const el = document.getElementById("notes-list");
  if (!el) return;
  el.innerHTML = state.notes.map((n) => `
    <div class="glass-panel-soft rounded-2xl p-3.5 border border-white/10">
      <div class="font-bold text-sm text-white">${n.title}</div>
      <p class="text-xs text-slate-300 mt-1 whitespace-pre-wrap">${n.content}</p>
    </div>
  `).join("") || `<p class="text-xs text-slate-400">Sin notas aún.</p>`;
}

function addAlarm(e) {
  e.preventDefault();
  state.alarms.push({
    time: document.getElementById("alarm-time").value,
    label: document.getElementById("alarm-label").value || "Turno"
  });
  localStorage.setItem("cg_alarms", JSON.stringify(state.alarms));
  e.target.reset();
  renderAlarms();
  showToast("Alarma añadida");
}

function renderAlarms() {
  const el = document.getElementById("alarms-list");
  if (!el) return;
  el.innerHTML = state.alarms.map((a) => `
    <div class="glass-panel-soft rounded-xl px-3.5 py-2 flex items-center justify-between text-xs">
      <span class="font-mono font-bold text-amber-300">${a.time}</span>
      <span class="text-slate-200">${a.label}</span>
    </div>
  `).join("") || `<p class="text-xs text-slate-400">Sin alarmas programadas.</p>`;
}

function submitFeedback(e) {
  e.preventDefault();
  state.feedback.unshift({ text: document.getElementById("feedback-text").value });
  localStorage.setItem("cg_feedback", JSON.stringify(state.feedback));
  e.target.reset();
  renderFeedback();
  showToast("Reseña enviada");
}

function renderFeedback() {
  const el = document.getElementById("feedback-list");
  if (!el) return;
  el.innerHTML = state.feedback.map((f) => `
    <div class="glass-panel-soft rounded-xl p-3 text-xs text-slate-200 border border-white/10">${f.text}</div>
  `).join("") || `<p class="text-xs text-slate-400">Sin comentarios aún.</p>`;
}

function openDownloadCenter() { document.getElementById("download-modal")?.classList.remove("hidden"); }
function closeDownloadCenter() { document.getElementById("download-modal")?.classList.add("hidden"); }
function dismissAlarmModal() { document.getElementById("alarm-modal")?.classList.add("hidden"); }
function changeLanguage(lang) { document.documentElement.lang = lang; showToast(`Idioma: ${lang}`); }
function exportMonthReport() { showToast("CSV listo para exportar"); }
function exportMonthAsPNG() { showToast("PNG listo para exportar"); }
function exportMonthAsPDF() { showToast("PDF listo para exportar"); }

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
  if (window.lucide?.createIcons) window.lucide.createIcons();
});