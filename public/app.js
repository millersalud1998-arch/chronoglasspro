import { initializeApp } from 'firebase/app';
import {
  getAuth, GoogleAuthProvider, FacebookAuthProvider, OAuthProvider,
  signInWithPopup, signInWithRedirect, getRedirectResult,
  onAuthStateChanged, signOut, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, sendEmailVerification,
  sendPasswordResetEmail, updateProfile, RecaptchaVerifier,
  signInWithPhoneNumber, setPersistence, browserLocalPersistence,
  browserSessionPersistence
} from 'firebase/auth';
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, collection, getDocs,
  serverTimestamp
} from 'firebase/firestore';
import {
  getStorage, ref, uploadBytes, getDownloadURL, deleteObject
} from 'firebase/storage';

const firebaseConfig = {
  apiKey: "AIzaSyDtMr0EvSFB9mTswByNOVbs16jZNQmbLCw",
  authDomain: "chronoglasspro.firebaseapp.com",
  projectId: "chronoglasspro",
  storageBucket: "chronoglasspro.firebasestorage.app",
  messagingSenderId: "927073895590",
  appId: "1:927073895590:web:e198a2fcdd917052672067",
  measurementId: "G-EBJVLJRNXF"
};

let firebaseApp = null;
let auth = null;
let db = null;
let storage = null;
let analyticsStarted = false;
try {
  firebaseApp = initializeApp(firebaseConfig);
  auth = getAuth(firebaseApp);
  db = getFirestore(firebaseApp);
  storage = getStorage(firebaseApp);
  auth.languageCode = window.currentLanguage ? window.currentLanguage() : "es";
} catch (err) {
  console.warn("Firebase no se pudo inicializar:", err?.message || err);
}

async function initAnalytics() {
  if (!firebaseApp || analyticsStarted) return;
  if (localStorage.getItem("cg_analytics_consent") !== "granted") return;
  try {
    const { getAnalytics, isSupported } = await import("firebase/analytics");
    if (await isSupported()) {
      getAnalytics(firebaseApp);
      analyticsStarted = true;
    }
  } catch (_) {
    // Analytics es opcional: nunca debe romper la web/app.
  }
}

function setAnalyticsConsent(granted) {
  localStorage.setItem("cg_analytics_consent", granted ? "granted" : "denied");
  document.getElementById("analytics-consent")?.classList.add("hidden");
  if (granted) initAnalytics();
}

function initAnalyticsConsent() {
  const choice = localStorage.getItem("cg_analytics_consent");
  if (choice === "granted") initAnalytics();
  else if (!choice) document.getElementById("analytics-consent")?.classList.remove("hidden");
}

// ⚠️ PEGA AQUÍ tu sitekey real de Turnstile (Cloudflare > Turnstile >
// tu widget para chrosnoglasspro.com). Es la clave PÚBLICA, no la secreta.
// Mientras siga el texto de ejemplo, Turnstile no se carga y no da errores.
const TURNSTILE_SITE_KEY = "TU_TURNSTILE_SITE_KEY";
let turnstileToken = "";
let turnstileWidgetId = null;

function initTurnstile() {
  const box = document.getElementById("turnstile-widget");
  const status = document.getElementById("turnstile-status");
  if (!box || turnstileWidgetId !== null) return;
  if (!/^0x[0-9A-Za-z_-]+$/.test(TURNSTILE_SITE_KEY)) {
    if (status) {
      status.textContent = t("turnstile_pending");
      status.classList.remove("hidden");
    }
    return;
  }
  const render = () => {
    if (!window.turnstile || turnstileWidgetId !== null) return;
    turnstileWidgetId = window.turnstile.render(box, {
      sitekey: TURNSTILE_SITE_KEY,
      theme: "dark",
      language: window.currentLanguage ? window.currentLanguage() : "es",
      callback: (token) => { turnstileToken = token; },
      "expired-callback": () => { turnstileToken = ""; },
      "error-callback": () => {
        turnstileToken = "";
        if (status) {
          status.textContent = t("turnstile_failed");
          status.classList.remove("hidden");
        }
        return true; // error ya gestionado: sin ruido en consola
      }
    });
  };
  if (window.turnstile) { render(); return; }
  const s = document.createElement("script");
  s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  s.async = true;
  s.onload = render;
  s.onerror = () => {
    if (status) {
      status.textContent = t("turnstile_connection");
      status.classList.remove("hidden");
    }
  };
  document.head.appendChild(s);
}

const STATUS_META = {
  online: { labelKey: "status_online", dot: "bg-emerald-400" },
  busy:   { labelKey: "status_busy",  dot: "bg-rose-500" },
  idle:   { labelKey: "status_idle", dot: "bg-amber-400" }
};
function statusLabel(status) {
  return t(STATUS_META[status]?.labelKey || "status_online");
}
function formatNumber(value, digits = 2) {
  return new Intl.NumberFormat(window.currentLocale ? window.currentLocale() : "es-ES", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  }).format(Number(value) || 0);
}
function formatMoney(value) {
  return `${formatNumber(value)} ${CURRENCY_SYMBOL[state.currency] || "zł"}`;
}

function loadJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}
function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));
}

const state = {
  currency: "PLN",
  timezone: "auto",
  year: new Date().getFullYear(),
  month: new Date().getMonth(),
  selectedDay: new Date().toISOString().slice(0, 10),
  userStatus: localStorage.getItem("cg_status") || "online",
  activeChatRoom: "public",
  activeChatTitle: "",
  currentUser: null,
  profile: null,
  isAdmin: false,
  authDisplayName: "",
  authProviderId: "",
  deferredPrompt: null,
  authMode: "login",
  authFlowInProgress: false,
  phoneConfirmation: null,
  recaptchaVerifier: null,
  entries: loadJSON("cg_entries", {}),
  notes: loadJSON("cg_notes", []),
  alarms: loadJSON("cg_alarms", []),
  feedback: loadJSON("cg_feedback", []),
  chatMessages: loadJSON("cg_chat", '{"public":[]}'),
  directory: [
    { id: "u1", name: "Fari", status: "online" },
    { id: "u2", nameKey: "support", status: "busy" },
    { id: "u3", nameKey: "night_shift", status: "idle" }
  ]
};

const CURRENCY_SYMBOL = { PLN: "zł", EUR: "€", USD: "$" };

function detectInstallPlatform() {
  const ua = navigator.userAgent || "";
  const platform = navigator.userAgentData?.platform || navigator.platform || "";
  if (/Android/i.test(ua)) return "android";
  if (/iPhone|iPad|iPod/i.test(ua) || (platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "ios";
  if (/Win/i.test(platform) || /Windows/i.test(ua)) return "windows";
  if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) return "macos";
  if (/Linux|X11/i.test(platform + ua)) return "linux";
  return "generic";
}

function isInstalledApp() {
  return window.matchMedia?.("(display-mode: standalone)").matches ||
    window.matchMedia?.("(display-mode: fullscreen)").matches ||
    window.navigator.standalone === true;
}

function installInstructions(platform = detectInstallPlatform()) {
  if (isInstalledApp()) return t("already_installed");
  return t(`install_${platform}`) || t("install_generic");
}

function renderDownloadCenter(platform = detectInstallPlatform()) {
  const detected = document.getElementById("download-detected");
  const instructions = document.getElementById("download-instructions");
  const primary = document.getElementById("download-primary");
  const names = { android: "Android", ios: "Apple / iOS", windows: "Windows", macos: "macOS", linux: "Linux", generic: "Web" };
  if (detected) detected.textContent = t("detected_device", { device: names[platform] || "Web" });
  if (instructions) instructions.textContent = installInstructions(platform);
  if (primary) primary.textContent = isInstalledApp() ? t("already_installed") : t("install_now");
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  state.deferredPrompt = e;
  renderDownloadCenter();
});
window.addEventListener("appinstalled", () => {
  state.deferredPrompt = null;
  renderDownloadCenter();
});

async function triggerInstall(platform = detectInstallPlatform()) {
  renderDownloadCenter(platform);
  if (isInstalledApp()) {
    showToast(t("already_installed"));
    return;
  }
  if (state.deferredPrompt) {
    const promptEvent = state.deferredPrompt;
    state.deferredPrompt = null;
    await promptEvent.prompt();
    await promptEvent.userChoice.catch(() => null);
    renderDownloadCenter(platform);
    return;
  }
  const instructions = document.getElementById("download-instructions");
  if (instructions) instructions.textContent = installInstructions(platform);
  showToast(installInstructions(platform));
}

// ---------- Firebase Authentication ----------
function setAuthMessage(message = "", isError = false) {
  const errorEl = document.getElementById("auth-error");
  const statusEl = document.getElementById("auth-status");
  if (errorEl) {
    errorEl.textContent = isError ? message : "";
    errorEl.classList.toggle("hidden", !isError || !message);
  }
  if (statusEl) {
    statusEl.textContent = !isError ? message : "";
    statusEl.classList.toggle("hidden", isError || !message);
  }
}

function authErrorMessage(err) {
  const keys = {
    "auth/invalid-email": "err_invalid_email",
    "auth/missing-password": "err_missing_password",
    "auth/weak-password": "err_weak_password",
    "auth/email-already-in-use": "err_email_in_use",
    "auth/invalid-credential": "err_invalid_credential",
    "auth/user-not-found": "err_user_not_found",
    "auth/wrong-password": "err_wrong_password",
    "auth/user-disabled": "err_user_disabled",
    "auth/too-many-requests": "err_too_many",
    "auth/network-request-failed": "err_network",
    "auth/popup-closed-by-user": "err_popup_closed",
    "auth/cancelled-popup-request": "err_popup_cancelled",
    "auth/account-exists-with-different-credential": "err_account_different",
    "auth/operation-not-allowed": "err_not_allowed",
    "auth/unauthorized-domain": "err_unauthorized_domain",
    "auth/invalid-phone-number": "err_invalid_phone",
    "auth/missing-phone-number": "err_missing_phone",
    "auth/invalid-verification-code": "err_invalid_code",
    "auth/code-expired": "err_code_expired",
    "auth/captcha-check-failed": "err_captcha",
    "auth/quota-exceeded": "err_quota",
    "auth/missing-verification-code": "err_missing_code"
  };
  return t(keys[err?.code] || "err_generic");
}

function requireAuth() {
  if (auth) return true;
  setAuthMessage(t("err_firebase_init"), true);
  return false;
}

function setAuthBusy(busy) {
  document.querySelectorAll(
    "#auth-screen button, #auth-screen input"
  ).forEach((el) => { el.disabled = busy; });
}

function providerLabel(user) {
  const providerId = user?.providerData?.[0]?.providerId || state.authProviderId || "";
  if (providerId === "password") return t("provider_email");
  if (providerId === "phone") return t("provider_phone");
  return {
    "google.com": "Google",
    "microsoft.com": "Microsoft",
    "facebook.com": "Facebook",
    "apple.com": "Apple"
  }[providerId] || "Firebase";
}

function rememberLoginChecked() {
  return document.getElementById("remember-login")?.checked !== false;
}

async function applyAuthPersistence() {
  const remember = rememberLoginChecked();
  localStorage.setItem("cg_remember_login", remember ? "1" : "0");
  await setPersistence(
    auth,
    remember ? browserLocalPersistence : browserSessionPersistence
  );
}

async function offerBrowserCredentialSave(email, password, name = "") {
  if (!rememberLoginChecked() || !window.PasswordCredential || !navigator.credentials?.store) return;
  try {
    const credential = new PasswordCredential({ id: email, password, name: name || email });
    await navigator.credentials.store(credential);
  } catch (_) {
    // El navegador decide si ofrece guardar; nunca bloquear el acceso.
  }
}

function showAuthScreen() {
  document.getElementById("app-screen")?.classList.add("hidden");
  document.getElementById("auth-screen")?.classList.remove("hidden");
  closeSidebar();
}

async function handleAuthUser(user) {
  if (!user) {
    state.currentUser = null;
    state.profile = null;
    state.isAdmin = false;
    showAuthScreen();
    return;
  }
  const usesPassword = user.providerData?.some(
    (provider) => provider.providerId === "password"
  );
  if (usesPassword && !user.emailVerified) {
    setAuthMessage(t("msg_verify_email"), true);
    await signOut(auth).catch(() => {});
    showAuthScreen();
    return;
  }
  setAuthMessage("");
  state.currentUser = user;
  state.authDisplayName = user.displayName || user.email || user.phoneNumber || "";
  state.authProviderId = user.providerData?.[0]?.providerId || "";
  enterDashboard();
  loadProfile().catch(() => {});
  refreshAdminClaim().catch(() => {});
}

function initAuth() {
  if (!requireAuth()) return;
  getRedirectResult(auth).catch((err) => {
    setAuthMessage(authErrorMessage(err), true);
  });
  onAuthStateChanged(auth, (user) => {
    if (state.authFlowInProgress) return;
    handleAuthUser(user).catch((err) => {
      setAuthMessage(authErrorMessage(err), true);
      showAuthScreen();
    });
  });
}

async function socialLogin(providerName) {
  if (!requireAuth()) return;
  let provider;
  if (providerName === "Google") {
    provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
  } else if (providerName === "Facebook") {
    provider = new FacebookAuthProvider();
    provider.addScope("email");
    provider.addScope("public_profile");
  } else if (providerName === "Microsoft") {
    provider = new OAuthProvider("microsoft.com");
    provider.addScope("email");
    provider.addScope("profile");
    provider.setCustomParameters({ prompt: "select_account", tenant: "common" });
  } else if (providerName === "Apple") {
    provider = new OAuthProvider("apple.com");
    provider.addScope("email");
    provider.addScope("name");
  } else {
    return;
  }

  setAuthMessage("");
  const useRedirect =
    window.matchMedia?.("(pointer: coarse)").matches ||
    window.matchMedia?.("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
  try {
    await applyAuthPersistence();
    if (useRedirect) {
      await signInWithRedirect(auth, provider);
      return;
    }
    setAuthBusy(true);
    await signInWithPopup(auth, provider);
    showToast(t("connected_with", { provider: providerName }));
  } catch (err) {
    if (err?.code === "auth/popup-blocked") {
      await signInWithRedirect(auth, provider).catch((redirectErr) => {
        setAuthMessage(authErrorMessage(redirectErr), true);
      });
      return;
    }
    setAuthMessage(authErrorMessage(err), true);
  } finally {
    setAuthBusy(false);
  }
}

function setAuthMode(mode) {
  state.authMode = mode === "register" ? "register" : "login";
  const isRegister = state.authMode === "register";
  document.getElementById("auth-tab-login")
    ?.classList.toggle("active", !isRegister);
  document.getElementById("auth-tab-register")
    ?.classList.toggle("active", isRegister);
  document.getElementById("register-name-wrap")
    ?.classList.toggle("hidden", !isRegister);
  document.getElementById("register-confirm-wrap")
    ?.classList.toggle("hidden", !isRegister);
  const confirm = document.getElementById("register-password-confirm");
  if (confirm) confirm.required = isRegister;
  const password = document.getElementById("login-password");
  if (password) {
    password.autocomplete = isRegister ? "new-password" : "current-password";
  }
  const email = document.getElementById("login-email");
  if (email) email.autocomplete = isRegister ? "email" : "username";
  const submit = document.getElementById("auth-submit");
  if (submit) {
    submit.dataset.i18n = isRegister ? "auth_register" : "auth_login";
    submit.textContent = t(isRegister ? "auth_register" : "auth_login");
  }
  document.getElementById("auth-reset")
    ?.classList.toggle("hidden", isRegister);
  setAuthMessage("");
}

async function handleEmailAuth(e) {
  e.preventDefault();
  if (!requireAuth()) return;
  const email = document.getElementById("login-email")?.value.trim() || "";
  const password = document.getElementById("login-password")?.value || "";
  setAuthMessage("");
  state.authFlowInProgress = true;
  setAuthBusy(true);
  try {
    await applyAuthPersistence();
    if (state.authMode === "register") {
      const confirm =
        document.getElementById("register-password-confirm")?.value || "";
      if (password !== confirm) {
        setAuthMessage(t("err_passwords_mismatch"), true);
        return;
      }
      const credential = await createUserWithEmailAndPassword(
        auth, email, password
      );
      const name = document.getElementById("register-name")?.value.trim();
      if (name) {
        await updateProfile(credential.user, { displayName: name })
          .catch(() => {});
      }
      await sendEmailVerification(credential.user);
      await offerBrowserCredentialSave(email, password, name || "");
      await signOut(auth);
      showAuthScreen();
      setAuthMode("login");
setAuthMessage(t("msg_account_created"));
      return;
    }

    const credential = await signInWithEmailAndPassword(auth, email, password);
    if (!credential.user.emailVerified) {
      await sendEmailVerification(credential.user).catch(() => {});
      await signOut(auth);
      showAuthScreen();
setAuthMessage(t("msg_email_resent"), true);
      return;
    }
    await offerBrowserCredentialSave(email, password, credential.user.displayName || "");
    await handleAuthUser(credential.user);
    showToast(t("session_started"));
  } catch (err) {
    setAuthMessage(authErrorMessage(err), true);
  } finally {
    state.authFlowInProgress = false;
    setAuthBusy(false);
  }
}

async function resetPassword() {
  if (!requireAuth()) return;
  const email = document.getElementById("login-email")?.value.trim() || "";
  if (!email) {
    setAuthMessage(t("msg_reset_needed"), true);
    return;
  }
  setAuthBusy(true);
  try {
    await sendPasswordResetEmail(auth, email);
    setAuthMessage(t("msg_reset_sent"));
  } catch (err) {
    setAuthMessage(authErrorMessage(err), true);
  } finally {
    setAuthBusy(false);
  }
}

function normalizePhone(value) {
  return String(value || "").replace(/[\s().-]/g, "");
}

function resetRecaptcha() {
  try { state.recaptchaVerifier?.clear(); } catch {}
  state.recaptchaVerifier = null;
  const box = document.getElementById("recaptcha-container");
  if (box) box.innerHTML = "";
}

async function startPhoneLogin(e) {
  e.preventDefault();
  if (!requireAuth()) return;
  const phone = normalizePhone(
    document.getElementById("login-phone")?.value
  );
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
setAuthMessage(t("err_invalid_phone"), true);
    return;
  }
  setAuthMessage("");
  setAuthBusy(true);
  try {
    await applyAuthPersistence();
    if (!state.recaptchaVerifier) {
      state.recaptchaVerifier = new RecaptchaVerifier(
        auth,
        "recaptcha-container",
        { size: "invisible" }
      );
    }
    state.phoneConfirmation = await signInWithPhoneNumber(
      auth, phone, state.recaptchaVerifier
    );
    document.getElementById("phone-code-wrap")
      ?.classList.remove("hidden");
    document.getElementById("login-phone-code")?.focus();
    setAuthMessage(t("msg_sms_sent"));
  } catch (err) {
    resetRecaptcha();
    setAuthMessage(authErrorMessage(err), true);
  } finally {
    setAuthBusy(false);
  }
}

async function verifyPhoneCode() {
  if (!requireAuth()) return;
  const code = document.getElementById("login-phone-code")?.value.trim() || "";
  if (!state.phoneConfirmation) {
    setAuthMessage(t("msg_request_code_first"), true);
    return;
  }
  if (!code) {
    setAuthMessage(t("err_missing_code"), true);
    return;
  }
  setAuthBusy(true);
  try {
    await state.phoneConfirmation.confirm(code);
    state.phoneConfirmation = null;
    showToast(t("phone_session_started"));
  } catch (err) {
    setAuthMessage(authErrorMessage(err), true);
  } finally {
    setAuthBusy(false);
  }
}

function renderHeaderIdentity() {
  const username = document.getElementById("header-username");
  const provider = document.getElementById("header-provider");
  if (username) username.textContent = state.authDisplayName || t("user");
  if (provider) provider.textContent = `${t("verified_session")} · ${providerLabel(state.currentUser)}`;
}

function enterDashboard() {
  document.getElementById("auth-screen")?.classList.add("hidden");
  document.getElementById("app-screen")?.classList.remove("hidden");
  renderHeaderIdentity();
  setMyStatus(state.userStatus);
  switchTab("calendar");
  renderCalendar();
  selectDay(state.selectedDay);
  updateKPIs();
  renderNotes();
  renderAlarms();
  renderFeedback();
  renderChatMessages();
  renderEmployerReportSheet();
  renderProfile();
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

async function logout() {
  closeSidebar();
  if (auth) await signOut(auth).catch(() => {});
  state.currentUser = null;
  state.profile = null;
  state.isAdmin = false;
  document.getElementById("admin-tab-btn")?.classList.add("hidden");
  showAuthScreen();
}

function setMyStatus(status) {
  state.userStatus = STATUS_META[status] ? status : "online";
  localStorage.setItem("cg_status", state.userStatus);
  const sel = document.getElementById("my-status-select");
  const dot = document.getElementById("header-status-dot");
  if (sel) sel.value = state.userStatus;
  if (dot) dot.className = `absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-slate-950 ${STATUS_META[state.userStatus].dot}`;
}

function setSidebar(open) {
  const sidebar = document.getElementById("cg-sidebar");
  const overlay = document.getElementById("cg-sidebar-overlay");
  const toggle = document.getElementById("cg-sidebar-toggle");
  if (!sidebar) return;
  sidebar.classList.toggle("open", open);
  overlay?.classList.toggle("open", open);
  toggle?.setAttribute("aria-expanded", String(open));
  toggle?.setAttribute("aria-label", t(open ? "close_menu" : "open_menu"));
}
function toggleSidebar() {
  const sidebar = document.getElementById("cg-sidebar");
  setSidebar(!sidebar?.classList.contains("open"));
}
function closeSidebar() { setSidebar(false); }
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeSidebar();
});
window.addEventListener("resize", () => {
  if (window.innerWidth >= 1024) closeSidebar();
});

function switchTab(tab) {
  ["calendar", "chat", "notes", "alarms", "feedback", "profile", "report", "admin"].forEach((v) => {
    const el = document.getElementById(`view-${v}`);
    if (!el) return;
    const active = v === tab;
    el.classList.toggle("hidden", !active);
    el.classList.toggle("grid", active);
  });
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.classList.toggle("active-tab", btn.dataset.tab === tab);
  });
  if (tab === "report") renderEmployerReportSheet();
  if (tab === "profile") renderProfile();
  if (window.innerWidth < 1024) closeSidebar();
}

function setCurrency(curr) {
  state.currency = curr;
  const sym = CURRENCY_SYMBOL[curr] || "zł";
  document.querySelectorAll(".active-curr-symbol").forEach((el) => (el.textContent = sym));
  updateKPIs();
  updateLivePreview();
}

function setManualTimezone(tz) { state.timezone = tz; updateClock(); }
function localizeTimezoneOptions() {
  const select = document.getElementById("timezone-selector");
  if (!select) return;
  const labels = {
    auto: t("auto"),
    "Europe/Warsaw": `🇵🇱 ${t("country_poland")}`,
    "America/Bogota": `🇨🇴 ${t("country_colombia")}`,
    "Europe/Madrid": `🇪🇸 ${t("country_spain")}`
  };
  [...select.options].forEach((option) => {
    if (labels[option.value]) option.textContent = labels[option.value];
  });
}

function updateClock() {
  const el = document.getElementById("live-country-clock");
  if (!el) return;
  const opts = state.timezone === "auto" ? {} : { timeZone: state.timezone };
  el.textContent = new Date().toLocaleTimeString(window.currentLocale ? window.currentLocale() : "es-ES", { hour12: true, ...opts });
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
  titleEl.textContent = dateObj.toLocaleDateString(window.currentLocale ? window.currentLocale() : "es-ES", { month: "long", year: "numeric" });
  const weekdayFormatter = new Intl.DateTimeFormat(window.currentLocale ? window.currentLocale() : "es-ES", { weekday: "short" });
  headerEl.innerHTML = Array.from({ length: 7 }, (_, i) =>
    `<div>${escapeHTML(weekdayFormatter.format(new Date(2026, 11, 21 + i)))}</div>`
  ).join("");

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
        <span class="text-[10px] ${entry?.isPayday ? "text-amber-300" : "text-emerald-300"}">${entry ? (entry.isPayday ? escapeHTML(t("payday_badge")) : `${formatNumber(entry.hours)}h`) : ""}</span>
      </button>
    `);
  }
  gridEl.innerHTML = cells.join("");
}

function selectDay(key) {
  state.selectedDay = key;
  document.getElementById("selected-date-label").textContent = new Date(`${key}T12:00:00`)
    .toLocaleDateString(window.currentLocale ? window.currentLocale() : "es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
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
  const txt = isPayday ? t("payday_excluded") : formatMoney(h * r);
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
  showToast(t("toast_day_saved"));
}

function deleteDayEntry() {
  delete state.entries[state.selectedDay];
  localStorage.setItem("cg_entries", JSON.stringify(state.entries));
  selectDay(state.selectedDay);
  updateKPIs();
  showToast(t("toast_record_deleted"));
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
  document.getElementById("kpi-total-hours").textContent = `${formatNumber(hours)} h`;
  document.getElementById("kpi-days-count").textContent = t("kpi_days", { count: formatNumber(count, 0) });
  document.getElementById("kpi-total-earnings").textContent = formatMoney(total);
  document.getElementById("kpi-avg-rate").textContent = formatMoney(avg);
}

function searchChatUsers(query) {
  const q = query.trim().toLowerCase();
  const box = document.getElementById("chat-user-results");
  if (!box) return;
  const displayName = (u) => u.nameKey ? t(u.nameKey) : u.name;
  const list = state.directory.filter((u) => !q || displayName(u).toLowerCase().includes(q));
  box.innerHTML = list.map((u) => {
    const meta = STATUS_META[u.status] || STATUS_META.idle;
    return `
      <button type="button" onclick="selectChatRoom('dm-${u.id}')" class="glass-btn w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs cursor-pointer">
        <span>${escapeHTML(displayName(u))}</span>
        <span class="w-2.5 h-2.5 rounded-full ${meta.dot}" title="${escapeHTML(statusLabel(u.status))}"></span>
      </button>
    `;
  }).join("");
}

function chatRoomTitle(roomId = state.activeChatRoom) {
  if (roomId === "public") return t("chat_public");
  const user = state.directory.find((u) => `dm-${u.id}` === roomId);
  const name = user ? (user.nameKey ? t(user.nameKey) : user.name) : t("user");
  return `💬 ${name}`;
}
function selectChatRoom(roomId) {
  state.activeChatRoom = roomId;
  state.activeChatTitle = chatRoomTitle(roomId);
  document.getElementById("chat-room-header").textContent = state.activeChatTitle;
  renderChatMessages();
}

function sendChatMessage(e) {
  e.preventDefault();
  const input = document.getElementById("chat-input");
  const text = input?.value.trim();
  if (!text) return;
  const room = state.activeChatRoom;
  if (!state.chatMessages[room]) state.chatMessages[room] = [];
  state.chatMessages[room].push({ text, status: state.userStatus, at: new Date().toLocaleTimeString(window.currentLocale ? window.currentLocale() : "es-ES", { hour12: true }) });
  localStorage.setItem("cg_chat", JSON.stringify(state.chatMessages));
  input.value = "";
  renderChatMessages();
}

function renderChatMessages() {
  const box = document.getElementById("chat-messages");
  if (!box) return;
  const header = document.getElementById("chat-room-header");
  if (header) header.textContent = chatRoomTitle();
  const msgs = state.chatMessages[state.activeChatRoom] || [];
  box.innerHTML = msgs.map((m) => `
    <div class="glass-panel-soft rounded-xl px-3 py-2 text-xs">
      <div class="flex items-center justify-between text-slate-400 mb-0.5">
        <span>${escapeHTML(statusLabel(m.status))}</span>
        <span>${m.at}</span>
      </div>
      <div class="text-white">${escapeHTML(m.text)}</div>
    </div>
  `).join("") || `<p class="text-xs text-slate-400">${escapeHTML(t("no_messages"))}</p>`;
}

function saveNote(e) {
  e.preventDefault();
  state.notes.unshift({ title: document.getElementById("note-title").value, content: document.getElementById("note-content").value });
  localStorage.setItem("cg_notes", JSON.stringify(state.notes));
  e.target.reset();
  renderNotes();
  showToast(t("toast_note_saved"));
}

function renderNotes() {
  const el = document.getElementById("notes-list");
  if (!el) return;
  el.innerHTML = state.notes.map((n) => `<div class="glass-panel-soft rounded-2xl p-3.5"><div class="font-bold text-sm text-white">${escapeHTML(n.title)}</div><p class="text-xs text-slate-300 mt-1">${escapeHTML(n.content)}</p></div>`).join("") || `<p class="text-xs text-slate-400">${escapeHTML(t("no_notes"))}</p>`;
}

function addAlarm(e) {
  e.preventDefault();
  state.alarms.push({ time: document.getElementById("alarm-time").value, label: document.getElementById("alarm-label").value || "" });
  localStorage.setItem("cg_alarms", JSON.stringify(state.alarms));
  e.target.reset();
  renderAlarms();
  showToast(t("toast_alarm_added"));
}

function renderAlarms() {
  const el = document.getElementById("alarms-list");
  if (!el) return;
  el.innerHTML = state.alarms.map((a) => `<div class="glass-panel-soft rounded-xl px-3.5 py-2 flex justify-between text-xs"><span class="font-mono text-amber-300">${escapeHTML(a.time)}</span><span>${escapeHTML(a.label || t("default_alarm"))}</span></div>`).join("") || `<p class="text-xs text-slate-400">${escapeHTML(t("no_alarms"))}</p>`;
}

function submitFeedback(e) {
  e.preventDefault();
  state.feedback.unshift({ text: document.getElementById("feedback-text").value });
  localStorage.setItem("cg_feedback", JSON.stringify(state.feedback));
  e.target.reset();
  renderFeedback();
  showToast(t("toast_feedback_sent"));
}

function renderFeedback() {
  const el = document.getElementById("feedback-list");
  if (!el) return;
  el.innerHTML = state.feedback.map((f) => `<div class="glass-panel-soft rounded-xl p-3 text-xs">${escapeHTML(f.text)}</div>`).join("") || `<p class="text-xs text-slate-400">${escapeHTML(t("no_feedback"))}</p>`;
}

function openDownloadCenter() {
  renderDownloadCenter();
  document.getElementById("download-modal")?.classList.remove("hidden");
}
function closeDownloadCenter() {
  document.getElementById("download-modal")?.classList.add("hidden");
}

function monthEntries() {
  const prefix = `${state.year}-${String(state.month + 1).padStart(2, "0")}-`;
  return Object.entries(state.entries)
    .filter(([key]) => key.startsWith(prefix))
    .sort(([a], [b]) => a.localeCompare(b));
}

async function downloadBlob(blob, filename) {
  const file = typeof File !== "undefined"
    ? new File([blob], filename, { type: blob.type })
    : null;
  const isAppleMobile = detectInstallPlatform() === "ios";
  if (isAppleMobile && file && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return;
    } catch (err) {
      if (err?.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportMonthReport() {
  const prefix = `${state.year}-${String(state.month + 1).padStart(2, "0")}`;
  const rows = [[t("csv_date"), t("csv_entry"), t("csv_exit"), t("csv_hours"), t("csv_rate"), t("csv_payday"), t("csv_note")]];
  monthEntries().forEach(([key, v]) => {
    rows.push([
      key,
      `${v.start || ""} ${v.startPeriod || ""}`.trim(),
      `${v.end || ""} ${v.endPeriod || ""}`.trim(),
      v.hours || 0,
      v.rate || 0,
      v.isPayday ? t("yes") : t("no"),
      v.note || ""
    ]);
  });
  const csv = rows
    .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(";"))
    .join("\r\n");
  await downloadBlob(
    new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }),
    `chrosnoglasspro-${prefix}.csv`
  );
  showToast(t("toast_csv"));
}

function reportTotals() {
  return monthEntries().reduce((acc, [, entry]) => {
    if (!entry.isPayday) {
      acc.hours += Number(entry.hours) || 0;
      acc.total += (Number(entry.hours) || 0) * (Number(entry.rate) || 0);
      acc.days += 1;
    }
    return acc;
  }, { hours: 0, total: 0, days: 0 });
}

function employeeName() {
  const profile = state.profile || {};
  const full = [profile.nombre, profile.apellidos].filter(Boolean).join(" ").trim();
  return full || state.authDisplayName || t("user");
}

function renderEmployerReportSheet() {
  const el = document.getElementById("employer-report");
  if (!el) return;
  const locale = window.currentLocale ? window.currentLocale() : "es-ES";
  const period = new Date(state.year, state.month, 1)
    .toLocaleDateString(locale, { month: "long", year: "numeric" });
  const generated = new Date().toLocaleString(locale);
  const totals = reportTotals();
  const rows = monthEntries().map(([key, entry]) => {
    const day = new Date(`${key}T12:00:00`).toLocaleDateString(locale, {
      weekday: "short", day: "numeric", month: "short"
    });
    const description = [
      entry.note,
      `${entry.start || ""} ${entry.startPeriod || ""} – ${entry.end || ""} ${entry.endPeriod || ""}`.trim(),
      entry.isPayday ? t("payday_badge") : ""
    ].filter(Boolean).join(" · ");
    return `<tr>
      <td>${escapeHTML(day)}</td>
      <td>${escapeHTML(description)}</td>
      <td>${escapeHTML(formatNumber(entry.hours))}</td>
      <td>${escapeHTML(formatMoney(entry.rate))}</td>
    </tr>`;
  }).join("");
  el.innerHTML = `
    <header class="cg-report-head">
      <div>
        <h2>${escapeHTML(t("report_title"))}</h2>
        <p>ChrosnoGlassPro · chrosnoglasspro.com</p>
      </div>
      <img src="./icon-192.png" alt="" />
    </header>
    <div class="cg-report-meta">
      <p><strong>${escapeHTML(t("employee"))}:</strong> ${escapeHTML(employeeName())}</p>
      <p><strong>${escapeHTML(t("period"))}:</strong> ${escapeHTML(period)}</p>
      <p><strong>${escapeHTML(t("generated"))}:</strong> ${escapeHTML(generated)}</p>
    </div>
    <div class="cg-report-table-wrap">
      <table class="cg-report-table">
        <thead><tr>
          <th>${escapeHTML(t("col_day"))}</th>
          <th>${escapeHTML(t("col_desc"))}</th>
          <th>${escapeHTML(t("col_hours"))}</th>
          <th>${escapeHTML(t("col_rate"))}</th>
        </tr></thead>
        <tbody>${rows || `<tr><td colspan="4">${escapeHTML(t("no_records"))}</td></tr>`}</tbody>
        <tfoot><tr>
          <td colspan="2">${escapeHTML(t("total_hours"))}: ${escapeHTML(formatNumber(totals.hours))} h</td>
          <td colspan="2">${escapeHTML(t("kpi_total_pay"))}: ${escapeHTML(formatMoney(totals.total))}</td>
        </tr></tfoot>
      </table>
    </div>
    <footer class="cg-report-foot">
      <p>${escapeHTML(t("footer_note"))}</p>
      <div class="cg-signature"><span>${escapeHTML(t("employer_sign"))}</span></div>
    </footer>`;
}

async function exportMonthAsPNG() {
  const totals = reportTotals();
  const period = new Date(state.year, state.month, 1)
    .toLocaleDateString(window.currentLocale ? window.currentLocale() : "es-ES", { month: "long", year: "numeric" });
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 675;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, 1200, 675);
  gradient.addColorStop(0, "#090d16");
  gradient.addColorStop(1, "#12345c");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1200, 675);
  ctx.fillStyle = "#22d3ee";
  ctx.font = "700 34px Arial";
  ctx.fillText("ChrosnoGlassPro", 70, 90);
  ctx.fillStyle = "#ffffff";
  ctx.font = "700 52px Arial";
  ctx.fillText(t("kpi_export"), 70, 175);
  ctx.font = "30px Arial";
  ctx.fillStyle = "#cbd5e1";
  ctx.fillText(`${employeeName()} · ${period}`, 70, 235);
  ctx.fillStyle = "#ffffff";
  ctx.font = "700 44px Arial";
  ctx.fillText(`${t("kpi_hours")}: ${formatNumber(totals.hours)} h`, 70, 345);
  ctx.fillText(`${t("kpi_total_pay")}: ${formatMoney(totals.total)}`, 70, 435);
  ctx.fillText(`${t("kpi_days", { count: formatNumber(totals.days, 0) })}`, 70, 525);
  ctx.font = "24px Arial";
  ctx.fillStyle = "#94a3b8";
  ctx.fillText("chrosnoglasspro.com", 70, 615);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) return;
  await downloadBlob(blob, `chrosnoglasspro-${state.year}-${String(state.month + 1).padStart(2, "0")}.png`);
  showToast(t("toast_png"));
}

function exportMonthAsPDF() {
  renderEmployerReportSheet();
  document.body.classList.add("printing-report");
  const cleanup = () => document.body.classList.remove("printing-report");
  window.addEventListener("afterprint", cleanup, { once: true });
  setTimeout(() => {
    window.print();
    setTimeout(cleanup, 1000);
  }, 50);
}

// ---------- Perfil protegido ----------
function countryName(code) {
  if (!code) return t("not_assigned");
  try {
    return new Intl.DisplayNames(
      [window.currentLocale ? window.currentLocale() : "es-ES"],
      { type: "region" }
    ).of(code) || code;
  } catch (_) {
    return code;
  }
}

function renderProfile() {
  const profile = state.profile || {};
  const setValue = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.value = value || t("not_assigned");
  };
  setValue("profile-first-name", profile.nombre);
  setValue("profile-surnames", profile.apellidos);
  setValue("profile-phone", profile.telefono);
  setValue("profile-country", profile.paisRegistro ? countryName(profile.paisRegistro) : "");
  const photo = document.getElementById("profile-photo");
  if (photo) {
    photo.src = profile.fotoURL || state.currentUser?.photoURL || "./icon-192.png";
    photo.alt = t("profile_photo");
  }
  const status = document.getElementById("profile-status");
  if (status && state.currentUser && !profile.nombre) {
    status.textContent = t("profile_incomplete");
  } else if (status && state.currentUser) {
    status.textContent = "";
  }
}

async function loadProfile() {
  if (!db || !state.currentUser) return;
  const snap = await getDoc(doc(db, "users", state.currentUser.uid));
  state.profile = snap.exists() ? snap.data() : null;
  renderProfile();
  renderEmployerReportSheet();
}

async function isRealPNG(file) {
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  return signature.every((value, index) => bytes[index] === value);
}

async function uploadProfilePhoto(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file || !state.currentUser || !db || !storage) return;
  const status = document.getElementById("profile-status");
  try {
    if (file.size >= 2 * 1024 * 1024) throw new Error(t("photo_too_large"));
    if (file.type !== "image/png" || !(await isRealPNG(file))) {
      throw new Error(t("invalid_png"));
    }
    if (status) status.textContent = t("loading");
    const uid = state.currentUser.uid;
    const fotoPath = `users/${uid}/avatar.png`;
    const avatarRef = ref(storage, fotoPath);
    await uploadBytes(avatarRef, file, { contentType: "image/png" });
    const fotoURL = await getDownloadURL(avatarRef);
    const profileRef = doc(db, "users", uid);
    if (state.profile) {
      await updateDoc(profileRef, {
        fotoURL,
        fotoPath,
        actualizadoEn: serverTimestamp()
      });
    } else {
      await setDoc(profileRef, {
        fotoURL,
        fotoPath,
        creadoEn: serverTimestamp(),
        actualizadoEn: serverTimestamp()
      });
    }
    state.profile = { ...(state.profile || {}), fotoURL, fotoPath };
    renderProfile();
    if (status) status.textContent = t("photo_updated");
    showToast(t("photo_updated"));
  } catch (err) {
    if (status) status.textContent = err?.message || t("profile_error");
  }
}

async function removeProfilePhoto() {
  if (!state.currentUser || !db || !storage) return;
  const status = document.getElementById("profile-status");
  try {
    const uid = state.currentUser.uid;
    await deleteObject(ref(storage, `users/${uid}/avatar.png`)).catch(() => {});
    if (state.profile) {
      await updateDoc(doc(db, "users", uid), {
        fotoURL: null,
        fotoPath: `users/${uid}/avatar.png`,
        actualizadoEn: serverTimestamp()
      });
      state.profile = { ...state.profile, fotoURL: null };
    }
    renderProfile();
    if (status) status.textContent = t("photo_removed");
    showToast(t("photo_removed"));
  } catch (_) {
    if (status) status.textContent = t("profile_error");
  }
}

// ---------- Administrador ----------
async function refreshAdminClaim() {
  if (!state.currentUser) return;
  const token = await state.currentUser.getIdTokenResult();
  state.isAdmin = token.claims.admin === true;
  document.getElementById("admin-tab-btn")?.classList.toggle("hidden", !state.isAdmin);
}

async function loadAdminUsers() {
  const box = document.getElementById("admin-users");
  const status = document.getElementById("admin-status");
  if (!box || !db || !state.isAdmin) return;
  box.innerHTML = `<p class="text-xs text-slate-400">${escapeHTML(t("loading"))}</p>`;
  try {
    const snap = await getDocs(collection(db, "users"));
    if (snap.empty) {
      box.innerHTML = `<p class="text-xs text-slate-400">${escapeHTML(t("no_users"))}</p>`;
      return;
    }
    box.innerHTML = snap.docs.map((item) => {
      const data = item.data();
      const name = [data.nombre, data.apellidos].filter(Boolean).join(" ") || t("not_assigned");
      return `<div class="glass-panel-soft rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
        <span><strong class="text-white">${escapeHTML(name)}</strong><br><span class="text-slate-400">${escapeHTML(item.id)}</span></span>
        <button type="button" class="glass-btn px-3 py-1.5 rounded-lg cursor-pointer" onclick="selectAdminUser('${escapeHTML(item.id)}')">${escapeHTML(t("select_user"))}</button>
      </div>`;
    }).join("");
    window.__cgAdminProfiles = Object.fromEntries(snap.docs.map((item) => [item.id, item.data()]));
  } catch (_) {
    box.innerHTML = "";
    if (status) status.textContent = t("admin_error");
  }
}

function selectAdminUser(uid) {
  const data = window.__cgAdminProfiles?.[uid] || {};
  const setValue = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.value = value || "";
  };
  setValue("admin-uid", uid);
  setValue("admin-first-name", data.nombre);
  setValue("admin-surnames", data.apellidos);
  setValue("admin-phone", data.telefono);
  setValue("admin-country", data.paisRegistro);
}

async function saveAdminProfile(event) {
  event.preventDefault();
  const status = document.getElementById("admin-status");
  if (!db || !state.isAdmin) return;
  const uid = document.getElementById("admin-uid")?.value.trim();
  const nombre = document.getElementById("admin-first-name")?.value.trim();
  const apellidos = document.getElementById("admin-surnames")?.value.trim();
  const telefonoRaw = document.getElementById("admin-phone")?.value.trim();
  const telefono = telefonoRaw ? normalizePhone(telefonoRaw) : null;
  const paisRegistro = document.getElementById("admin-country")?.value.trim().toUpperCase();
  if (telefono && !/^\+[1-9]\d{7,14}$/.test(telefono)) {
    if (status) status.textContent = t("err_invalid_phone");
    return;
  }
  try {
    const profileRef = doc(db, "users", uid);
    const existing = await getDoc(profileRef);
    const previous = existing.exists() ? existing.data() : {};
    await setDoc(profileRef, {
      nombre,
      apellidos,
      telefono,
      paisRegistro,
      fotoURL: previous.fotoURL || null,
      fotoPath: previous.fotoPath || `users/${uid}/avatar.png`,
      creadoEn: previous.creadoEn || serverTimestamp(),
      actualizadoEn: serverTimestamp()
    });
    if (status) status.textContent = t("profile_saved");
    showToast(t("profile_saved"));
    await loadAdminUsers();
    if (uid === state.currentUser?.uid) await loadProfile();
  } catch (_) {
    if (status) status.textContent = t("admin_error");
  }
}

// ---------- GPS ----------
function detectGPS() {
  const status = document.getElementById("gps-status");
  if (!navigator.geolocation) {
    if (status) status.textContent = t("gps_unavailable");
    return;
  }
  if (status) status.textContent = t("gps_detecting");
  navigator.geolocation.getCurrentPosition(
    (position) => {
      const coords = `${position.coords.latitude.toFixed(5)}, ${position.coords.longitude.toFixed(5)}`;
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      if (status) status.textContent = t("gps_detected", { coords, timezone });
    },
    () => {
      if (status) status.textContent = t("gps_denied");
    },
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
  );
}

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

function refreshLocalizedUI() {
  if (auth) auth.languageCode = window.currentLanguage ? window.currentLanguage() : "es";
  localizeTimezoneOptions();
  renderHeaderIdentity();
  setAuthMode(state.authMode);
  updateClock();
  renderCalendar();
  selectDay(state.selectedDay);
  updateKPIs();
  searchChatUsers(document.getElementById("chat-user-search")?.value || "");
  renderChatMessages();
  renderNotes();
  renderAlarms();
  renderFeedback();
  renderProfile();
  renderEmployerReportSheet();
  renderDownloadCenter();
  const turnstileStatus = document.getElementById("turnstile-status");
  if (turnstileStatus && !turnstileStatus.classList.contains("hidden")) {
    turnstileStatus.textContent = t("turnstile_pending");
  }
}
document.addEventListener("cg:languagechange", refreshLocalizedUI);

function initApp() {
  const remember = document.getElementById("remember-login");
  if (remember) {
    remember.checked = localStorage.getItem("cg_remember_login") !== "0";
    remember.addEventListener("change", () => {
      localStorage.setItem("cg_remember_login", remember.checked ? "1" : "0");
    });
  }
  localizeTimezoneOptions();
  updateClock();
  searchChatUsers("");
  renderChatMessages();
  renderEmployerReportSheet();
  renderDownloadCenter();
  initTurnstile();
  initAuth();
  initAnalyticsConsent();
  if (new URLSearchParams(location.search).get("install") === "1") {
    openDownloadCenter();
  }
  if (window.lucide?.createIcons) window.lucide.createIcons();
}
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initApp);
} else {
  initApp();
}

// Al cargar app.js como módulo, sus funciones no son globales:
// se exponen las que usa el HTML en onclick/onchange/onsubmit.
Object.assign(window, {
  triggerInstall, socialLogin, handleEmailAuth,
  handleCleanLogin: handleEmailAuth, setAuthMode, resetPassword,
  startPhoneLogin, verifyPhoneCode, logout, setMyStatus,
  switchTab, toggleSidebar, closeSidebar, setCurrency, setManualTimezone, changeMonth, selectDay,
  calculateHoursFromRange, updateLivePreview, saveDayEntry, deleteDayEntry,
  searchChatUsers, selectChatRoom, sendChatMessage, saveNote, addAlarm,
  submitFeedback, openDownloadCenter, closeDownloadCenter,
  exportMonthReport, exportMonthAsPNG, exportMonthAsPDF, showToast,
  uploadProfilePhoto, removeProfilePhoto, loadAdminUsers, selectAdminUser,
  saveAdminProfile, detectGPS, setAnalyticsConsent, renderEmployerReportSheet
});
