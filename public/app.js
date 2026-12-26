import { initializeApp } from 'firebase/app';
import {
  getAuth, GoogleAuthProvider, FacebookAuthProvider, OAuthProvider,
  signInWithPopup, signInWithRedirect, getRedirectResult,
  onAuthStateChanged, signOut, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, sendEmailVerification,
  sendPasswordResetEmail, updateProfile, RecaptchaVerifier,
  signInWithPhoneNumber, setPersistence, browserLocalPersistence,
  browserSessionPersistence, linkWithPopup, linkWithRedirect,
  linkWithCredential, linkWithPhoneNumber, EmailAuthProvider,
  PhoneAuthProvider, reauthenticateWithCredential,
  reauthenticateWithPopup, updatePassword, deleteUser
} from 'firebase/auth';
import {
  getFirestore, initializeFirestore, persistentLocalCache,
  persistentMultipleTabManager, doc, getDoc, setDoc, updateDoc,
  deleteDoc, collection, collectionGroup, getDocs, onSnapshot,
  query, where, orderBy, limit, serverTimestamp
} from 'firebase/firestore';
import {
  calculateEntryPay, grossHoursFromRange, holidayForDate, isWeekendDate
} from './payroll.js';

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
let analyticsStarted = false;
try {
  firebaseApp = initializeApp(firebaseConfig);
  auth = getAuth(firebaseApp);
  try {
    db = initializeFirestore(firebaseApp, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager()
      })
    });
  } catch (_) {
    db = getFirestore(firebaseApp);
  }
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
// Endpoint HTTPS de tu backend para verificar el token con la clave
// secreta. Déjalo vacío hasta desplegar functions-example; sin sitekey
// real Turnstile sigue desactivado y no produce errores.
const TURNSTILE_VERIFY_ENDPOINT = "";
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
      theme: resolvedTheme(),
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

async function verifyTurnstileIfConfigured(action = "auth") {
  if (!/^0x[0-9A-Za-z_-]+$/.test(TURNSTILE_SITE_KEY)) return true;
  if (!turnstileToken) throw new Error(t("turnstile_failed"));
  if (!TURNSTILE_VERIFY_ENDPOINT) return true;
  const response = await fetch(TURNSTILE_VERIFY_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: turnstileToken, action })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success !== true) throw new Error(t("turnstile_failed"));
  return true;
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
  avatar: null,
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
  chatMessages: loadJSON("cg_chat", { public: [] }),
  preferences: {
    theme: "dark", vision: "none", fontSize: "normal", reduceMotion: false,
    language: "es", currency: "PLN", timezone: "auto", hourFormat: "12",
    weekStart: "monday", country: "PL", gpsEnabled: false,
    notifications: { clock: true, alarms: true, chat: true },
    customHolidays: [], updatedAtMs: 0
  },
  jobs: loadJSON("cg_jobs", []),
  shifts: loadJSON("cg_shifts", []),
  selectedJobId: localStorage.getItem("cg_selected_job") || "default",
  teams: [],
  invitations: [],
  adminUsers: [],
  role: "employee",
  syncStatus: "pending",
  syncUnsubscribers: [],
  linkPhoneConfirmation: null,
  directory: [
    { id: "u1", name: "Fari", status: "online" },
    { id: "u2", nameKey: "support", status: "busy" },
    { id: "u3", nameKey: "night_shift", status: "idle" }
  ]
};

const CURRENCY_SYMBOL = {
  PLN: "zł", EUR: "€", USD: "$", GBP: "£", UAH: "₴",
  RUB: "₽", INR: "₹", COP: "$"
};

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
    clearUserMemory();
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
  loadLocalDataForUser(user.uid);
  enterDashboard();
  loadProfile().catch(() => {});
  refreshAdminClaim().catch(() => {});
  startSync().catch(() => {});
  renderSettingsAccount();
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
    await verifyTurnstileIfConfigured("social-login");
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
    await verifyTurnstileIfConfigured(state.authMode);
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
    await verifyTurnstileIfConfigured("phone-login");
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
  switchTab(new URLSearchParams(location.search).get("tab") || "calendar");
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
  stopSyncListeners();
  if (auth) await signOut(auth).catch(() => {});
  state.currentUser = null;
  state.profile = null;
  state.isAdmin = false;
  clearUserMemory();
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
  ["calendar", "chat", "notes", "alarms", "feedback", "work", "profile", "report", "admin"].forEach((v) => {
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
  if (tab === "profile") { renderProfile(); renderSettingsAccount(); }
  if (tab === "work") renderWork();
  if (window.innerWidth < 1024) closeSidebar();
}

function setCurrency(curr) {
  state.currency = curr;
  state.preferences.currency = curr;
  state.preferences.updatedAtMs = Date.now();
  savePreferencesLocal();
  applyPreferences();
  updateKPIs();
  updateLivePreview();
  renderEmployerReportSheet();
  syncPreferences();
}

function setManualTimezone(tz) {
  state.timezone = tz;
  state.preferences.timezone = tz;
  state.preferences.updatedAtMs = Date.now();
  savePreferencesLocal();
  applyPreferences();
  syncPreferences();
}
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
  el.textContent = new Date().toLocaleTimeString(window.currentLocale ? window.currentLocale() : "es-ES", { hour12: state.preferences.hourFormat !== "24", ...opts });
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
  const weekOffset = state.preferences.weekStart === "sunday" ? 0 : 1;
  headerEl.innerHTML = Array.from({ length: 7 }, (_, i) =>
    `<div>${escapeHTML(weekdayFormatter.format(new Date(2026, 11, 20 + weekOffset + i)))}</div>`
  ).join("");

  const firstDay = (dateObj.getDay() - weekOffset + 7) % 7;
  const daysInMonth = new Date(state.year, state.month + 1, 0).getDate();
  const cells = [];

  for (let i = 0; i < firstDay; i++) cells.push(`<div></div>`);
  for (let d = 1; d <= daysInMonth; d++) {
    const key = `${state.year}-${String(state.month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const entry = getEntry(key, state.selectedJobId);
    const active = key === state.selectedDay ? "border-cyan-400 bg-cyan-500/15" : "border-white/10 glass-panel-soft";
    const isHoliday = holidayForDate(key, currentJob().country || state.preferences.country, state.preferences.customHolidays);
    const badge = entry?.type && entry.type !== "work"
      ? t(`type_${entry.type}`)
      : entry?.isPayday ? t("payday_badge")
      : entry ? `${formatNumber(payrollForEntry(entry).baseHours)}h`
      : isHoliday ? t("type_holiday") : "";
    cells.push(`
      <button type="button" onclick="selectDay('${key}')" class="cal-day border ${active}">
        <span class="font-bold text-white">${d}${isHoliday ? ' <span class="cg-badge">★</span>' : ""}</span>
        <span class="text-[10px] ${entry?.isPayday || isHoliday ? "text-amber-300" : "text-emerald-300"}">${escapeHTML(badge)}</span>
      </button>
    `);
  }
  gridEl.innerHTML = cells.join("");
}

function selectDay(key) {
  state.selectedDay = key;
  document.getElementById("selected-date-label").textContent = new Date(`${key}T12:00:00`)
    .toLocaleDateString(window.currentLocale ? window.currentLocale() : "es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const job = currentJob();
  const entry = getEntry(key, state.selectedJobId) || {};
  const setValue = (id, value) => { const el = document.getElementById(id); if (el) el.value = value ?? ""; };
  setValue("entry-job", state.selectedJobId);
  setValue("entry-type", entry.type || "work");
  setValue("entry-start-time", entry.start || "");
  setValue("entry-start-period", entry.startPeriod || "AM");
  setValue("entry-end-time", entry.end || "");
  setValue("entry-end-period", entry.endPeriod || "PM");
  setValue("entry-hours", entry.grossHours ?? entry.hours ?? "");
  setValue("entry-rate", entry.rate ?? job.rate ?? "");
  document.getElementById("entry-payday").checked = Boolean(entry.isPayday);
  setValue("entry-note", entry.note || "");
  setValue("entry-break", entry.breakMinutes ?? 0);
  setValue("entry-overtime", entry.overtimeHours ?? "");
  setValue("entry-night", entry.nightHours ?? "");
  document.getElementById("entry-paid-absence").checked = Boolean(entry.paidAbsence);
  document.getElementById("entry-gps").checked = Boolean(entry.gps) || state.preferences.gpsEnabled;
  const history = document.getElementById("entry-history");
  if (history) {
    const items = Array.isArray(entry.history) ? entry.history : [];
    history.innerHTML = `<strong>${escapeHTML(t("correction_history"))}</strong>` +
      (items.length ? items.slice(-8).reverse().map((item) =>
        `<div>${escapeHTML(new Date(item.atMs).toLocaleString(window.currentLocale ? window.currentLocale() : "es-ES"))} · ${escapeHTML(item.byName || item.byUid || t("user"))}</div>`
      ).join("") : `<div>${escapeHTML(t("no_history"))}</div>`);
  }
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

function draftEntryFromForm() {
  const job = currentJob();
  const grossHours = parseFloat(document.getElementById("entry-hours")?.value) || 0;
  return {
    id: entryIdFor(state.selectedDay, state.selectedJobId),
    date: state.selectedDay,
    jobId: state.selectedJobId,
    jobName: job.name || "",
    company: job.company || "",
    project: job.project || "",
    teamId: job.teamId || "",
    country: job.country || state.preferences.country,
    currency: job.currency || state.currency,
    type: document.getElementById("entry-type")?.value || "work",
    start: document.getElementById("entry-start-time")?.value || "",
    startPeriod: document.getElementById("entry-start-period")?.value || "AM",
    end: document.getElementById("entry-end-time")?.value || "",
    endPeriod: document.getElementById("entry-end-period")?.value || "PM",
    grossHours,
    hours: grossHours,
    rate: parseFloat(document.getElementById("entry-rate")?.value) || 0,
    breakMinutes: parseFloat(document.getElementById("entry-break")?.value) || 0,
    overtimeHours: document.getElementById("entry-overtime")?.value === "" ? null : parseFloat(document.getElementById("entry-overtime")?.value) || 0,
    nightHours: document.getElementById("entry-night")?.value === "" ? null : parseFloat(document.getElementById("entry-night")?.value) || 0,
    paidAbsence: document.getElementById("entry-paid-absence")?.checked || false,
    isPayday: document.getElementById("entry-payday")?.checked || false,
    note: document.getElementById("entry-note")?.value || ""
  };
}
function updateLivePreview() {
  const draft = draftEntryFromForm();
  const payroll = payrollForEntry(draft);
  const txt = draft.isPayday ? t("payday_excluded") : formatMoney(payroll.total);
  document.getElementById("live-day-total").textContent = txt;
  document.getElementById("day-earned-pill").textContent = txt;
}

async function saveDayEntry(e) {
  e.preventDefault();
  const draft = draftEntryFromForm();
  const previous = getEntry(state.selectedDay, state.selectedJobId);
  let gps = previous?.gps || null;
  if (document.getElementById("entry-gps")?.checked && state.preferences.gpsEnabled && navigator.geolocation) {
    gps = await new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (position) => resolve({
          lat: Number(position.coords.latitude.toFixed(6)),
          lng: Number(position.coords.longitude.toFixed(6)),
          accuracy: Math.round(position.coords.accuracy || 0),
          capturedAtMs: Date.now()
        }),
        () => resolve(gps),
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 }
      );
    });
  }
  const payroll = payrollForEntry(draft);
  const history = Array.isArray(previous?.history) ? [...previous.history] : [];
  if (previous) {
    history.push({
      atMs: Date.now(),
      byUid: state.currentUser?.uid || "",
      byName: state.authDisplayName || "",
      before: {
        hours: previous.hours ?? previous.grossHours ?? 0,
        rate: previous.rate ?? 0,
        type: previous.type || "work",
        note: previous.note || ""
      },
      after: { hours: draft.grossHours, rate: draft.rate, type: draft.type, note: draft.note }
    });
  }
  const entry = {
    ...draft,
    hours: payroll.baseHours,
    regularHours: payroll.regularHours,
    overtimeHours: payroll.overtimeHours,
    nightHours: payroll.nightHours,
    isWeekend: payroll.isWeekend,
    isHoliday: payroll.isHoliday,
    total: payroll.total,
    gps,
    history: history.slice(-50),
    createdAtMs: previous?.createdAtMs || Date.now(),
    updatedAtMs: Date.now(),
    deleted: false
  };
  state.entries[entry.id] = entry;
  persistLocalData();
  renderCalendar();
  updateKPIs();
  renderEmployerReportSheet();
  selectDay(state.selectedDay);
  await syncDocument("entries", entry.id, entry);
  await syncTeamEntry(entry);
  showToast(t("toast_day_saved"));
}

async function deleteDayEntry() {
  const entry = getEntry(state.selectedDay, state.selectedJobId);
  if (entry) {
    delete state.entries[entry.id];
    persistLocalData();
    await syncTombstone("entries", entry.id, { date: entry.date, jobId: entry.jobId, teamId: entry.teamId || "" });
    if (entry.teamId) await syncTeamEntry({ ...entry, deleted: true, updatedAtMs: Date.now() });
  }
  selectDay(state.selectedDay);
  updateKPIs();
  renderEmployerReportSheet();
  showToast(t("toast_record_deleted"));
}

function updateKPIs() {
  const prefix = `${state.year}-${String(state.month + 1).padStart(2, "0")}-`;
  const sym = CURRENCY_SYMBOL[state.currency] || "zł";
  let hours = 0, total = 0, count = 0;
  Object.values(state.entries).forEach((v) => {
    const date = v.date || "";
    if (date.startsWith(prefix) && !v.isPayday && !v.deleted) {
      const payroll = payrollForEntry(v);
      hours += payroll.baseHours;
      total += payroll.total;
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

async function sendChatMessage(e) {
  e.preventDefault();
  const input = document.getElementById("chat-input");
  const text = input?.value.trim();
  if (!text) return;
  const room = state.activeChatRoom;
  const message = {
    id: makeId("msg"),
    roomId: room,
    text: text.slice(0, 1000),
    status: state.userStatus,
    senderUid: state.currentUser?.uid || "",
    senderName: state.authDisplayName || t("user"),
    at: new Date().toLocaleTimeString(window.currentLocale ? window.currentLocale() : "es-ES", { hour12: state.preferences.hourFormat !== "24" }),
    clientAtMs: Date.now(),
    updatedAtMs: Date.now()
  };
  if (!state.chatMessages[room]) state.chatMessages[room] = [];
  state.chatMessages[room].push(message);
  persistLocalData();
  input.value = "";
  renderChatMessages();
  if (room === "public" && db && state.currentUser) {
    await setDoc(doc(db, "chatRooms", "public", "messages", message.id), {
      ...message,
      serverCreatedAt: serverTimestamp()
    }, { merge: true }).catch(() => setSyncStatus("error"));
  } else {
    await syncDocument("chatMessages", message.id, message);
  }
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
        <span>${escapeHTML(m.senderName || statusLabel(m.status))} · ${escapeHTML(statusLabel(m.status))}</span>
        <span>${escapeHTML(m.at || "")}</span>
      </div>
      <div class="text-white">${escapeHTML(m.text)}</div>
    </div>
  `).join("") || `<p class="text-xs text-slate-400">${escapeHTML(t("no_messages"))}</p>`;
}

async function saveNote(e) {
  e.preventDefault();
  const note = {
    id: makeId("note"),
    title: document.getElementById("note-title").value,
    content: document.getElementById("note-content").value,
    createdAtMs: Date.now(), updatedAtMs: Date.now()
  };
  state.notes.unshift(note);
  persistLocalData();
  e.target.reset();
  renderNotes();
  await syncDocument("notes", note.id, note);
  showToast(t("toast_note_saved"));
}

function renderNotes() {
  const el = document.getElementById("notes-list");
  if (!el) return;
  el.innerHTML = state.notes.map((n) => `<div class="glass-panel-soft rounded-2xl p-3.5"><div class="font-bold text-sm text-white">${escapeHTML(n.title)}</div><p class="text-xs text-slate-300 mt-1">${escapeHTML(n.content)}</p><button type="button" class="glass-btn rounded-xl px-2 py-1 text-xs text-rose-300" onclick="deleteNote('${escapeHTML(n.id)}')">${escapeHTML(t("delete_note"))}</button></div>`).join("") || `<p class="text-xs text-slate-400">${escapeHTML(t("no_notes"))}</p>`;
}

async function addAlarm(e) {
  e.preventDefault();
  const alarm = {
    id: makeId("alarm"),
    time: document.getElementById("alarm-time").value,
    label: document.getElementById("alarm-label").value || "",
    enabled: true, days: [],
    createdAtMs: Date.now(), updatedAtMs: Date.now()
  };
  state.alarms.push(alarm);
  persistLocalData();
  e.target.reset();
  renderAlarms();
  await syncDocument("alarms", alarm.id, alarm);
  showToast(t("toast_alarm_added"));
}

function renderAlarms() {
  const el = document.getElementById("alarms-list");
  if (!el) return;
  el.innerHTML = state.alarms.map((a) => `<div class="glass-panel-soft rounded-xl px-3.5 py-2 flex justify-between text-xs"><span class="font-mono text-amber-300">${escapeHTML(a.time)}</span><span>${escapeHTML(a.label || t("default_alarm"))}</span><button type="button" class="glass-btn rounded-xl px-2 py-1 text-xs text-rose-300" onclick="deleteAlarm('${escapeHTML(a.id)}')">${escapeHTML(t("delete_alarm"))}</button></div>`).join("") || `<p class="text-xs text-slate-400">${escapeHTML(t("no_alarms"))}</p>`;
}

async function submitFeedback(e) {
  e.preventDefault();
  const item = {
    id: makeId("feedback"),
    text: document.getElementById("feedback-text").value,
    rating: Number(document.getElementById("feedback-rating")?.value) || 5,
    status: "private",
    createdAtMs: Date.now(), updatedAtMs: Date.now()
  };
  state.feedback.unshift(item);
  persistLocalData();
  e.target.reset();
  renderFeedback();
  await syncDocument("feedback", item.id, item);
  showToast(t("toast_feedback_sent"));
}

function renderFeedback() {
  const el = document.getElementById("feedback-list");
  if (!el) return;
  el.innerHTML = state.feedback.map((f) => `<div class="glass-panel-soft rounded-xl p-3 text-xs"><div>${"★".repeat(Math.max(1, Math.min(5, Number(f.rating) || 5)))}</div>${escapeHTML(f.text)}<div><button type="button" class="glass-btn rounded-xl px-2 py-1 text-xs text-rose-300" onclick="deleteFeedback('${escapeHTML(f.id)}')">${escapeHTML(t("delete_review"))}</button></div></div>`).join("") || `<p class="text-xs text-slate-400">${escapeHTML(t("no_feedback"))}</p>`;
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
  return Object.values(state.entries)
    .filter((entry) => !entry.deleted && String(entry.date || "").startsWith(prefix))
    .sort((a, b) => `${a.date} ${a.jobId}`.localeCompare(`${b.date} ${b.jobId}`))
    .map((entry) => [entry.id, entry]);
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
  const rows = [[t("csv_date"), t("csv_job"), t("csv_company"), t("csv_project"), t("csv_type"),
    t("csv_entry"), t("csv_exit"), t("csv_hours"), t("csv_break"), t("csv_overtime"),
    t("csv_night"), t("csv_rate"), t("csv_total"), t("csv_currency"), t("csv_payday"), t("csv_gps"), t("csv_note")]];
  reportRows().forEach(({ entry: v, payroll, job }) => {
    rows.push([
      v.date,
      job.name || v.jobName || "",
      job.company || v.company || "",
      job.project || v.project || "",
      t(`type_${v.type || "work"}`),
      `${v.start || ""} ${v.startPeriod || ""}`.trim(),
      `${v.end || ""} ${v.endPeriod || ""}`.trim(),
      payroll.baseHours,
      payroll.breakMinutes,
      payroll.overtimeHours,
      payroll.nightHours,
      payroll.rate,
      payroll.total,
      v.currency || job.currency || state.currency,
      v.isPayday ? t("yes") : t("no"),
      v.gps ? `${v.gps.lat},${v.gps.lng}` : "",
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
      const payroll = payrollForEntry(entry);
      acc.hours += payroll.baseHours;
      acc.regularHours += payroll.regularHours;
      acc.overtimeHours += payroll.overtimeHours;
      acc.nightHours += payroll.nightHours;
      acc.total += payroll.total;
      acc.days += 1;
    }
    return acc;
  }, { hours: 0, regularHours: 0, overtimeHours: 0, nightHours: 0, total: 0, days: 0 });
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
    const payroll = payrollForEntry(entry);
    const job = jobById(entry.jobId || "default");
    const description = [
      job.name || entry.jobName,
      job.company || entry.company,
      t(`type_${entry.type || "work"}`),
      entry.note,
      `${entry.start || ""} ${entry.startPeriod || ""} – ${entry.end || ""} ${entry.endPeriod || ""}`.trim(),
      payroll.breakMinutes ? `${t("break_minutes")}: ${payroll.breakMinutes}` : "",
      payroll.overtimeHours ? `${t("overtime_hours")}: ${formatNumber(payroll.overtimeHours)}` : "",
      payroll.nightHours ? `${t("night_hours")}: ${formatNumber(payroll.nightHours)}` : "",
      entry.isPayday ? t("payday_badge") : ""
    ].filter(Boolean).join(" · ");
    return `<tr>
      <td>${escapeHTML(day)}</td>
      <td>${escapeHTML(description)}</td>
      <td>${escapeHTML(formatNumber(payroll.baseHours))}</td>
      <td>${escapeHTML(formatMoney(payroll.rate))}<br><strong>${escapeHTML(formatMoney(payroll.total))}</strong></td>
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
    photo.src = state.avatar?.dataUrl || profile.fotoURL || state.currentUser?.photoURL || "./icon-192.png";
    photo.alt = t("profile_photo");
  }
  if (profile.role) state.role = profile.role;
  const status = document.getElementById("profile-status");
  if (status && state.currentUser && !profile.nombre) {
    status.textContent = t("profile_incomplete");
  } else if (status && state.currentUser) {
    status.textContent = "";
  }
}

const AVATAR_MAX_ORIGINAL_BYTES = 12 * 1024 * 1024;
const AVATAR_MAX_DATA_URL_CHARS = 750000;
const AVATAR_MAX_DIMENSION = 512;
const BACKUP_MAX_PAYLOAD_CHARS = 700000;

function avatarRef(uid = state.currentUser?.uid) {
  return doc(db, "users", uid, "private", "avatar");
}
function validAvatarData(value) {
  return !!value && typeof value.dataUrl === "string" &&
    value.dataUrl.startsWith("data:image/png;base64,") &&
    value.dataUrl.length <= AVATAR_MAX_DATA_URL_CHARS &&
    Number(value.width) >= 1 && Number(value.width) <= AVATAR_MAX_DIMENSION &&
    Number(value.height) >= 1 && Number(value.height) <= AVATAR_MAX_DIMENSION &&
    Number(value.width) === Number(value.height);
}
async function loadProfile() {
  if (!db || !state.currentUser) return;
  const uid = state.currentUser.uid;
  const [snap, avatarSnap] = await Promise.all([
    getDoc(doc(db, "users", uid)),
    getDoc(avatarRef(uid)).catch(() => null)
  ]);
  state.profile = snap.exists() ? snap.data() : null;
  const avatar = avatarSnap?.exists() ? avatarSnap.data() : null;
  state.avatar = validAvatarData(avatar) ? avatar : null;
  renderProfile();
  renderEmployerReportSheet();
}

async function readPNGHeader(file) {
  const bytes = new Uint8Array(await file.slice(0, 33).arrayBuffer());
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 33 || !signature.every((value, index) => bytes[index] === value)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ihdrLength = view.getUint32(8);
  const ihdrType = String.fromCharCode(...bytes.slice(12, 16));
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (ihdrLength !== 13 || ihdrType !== "IHDR" || !width || !height ||
      width > 12000 || height > 12000 || width * height > 80000000) return null;
  return { width, height };
}

async function decodePNG(file) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file); } catch (_) { /* fallback below */ }
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = url;
    });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function drawAvatarPNG(image, size, colorLevels = 256) {
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  const side = Math.min(sourceWidth, sourceHeight);
  const sx = Math.floor((sourceWidth - side) / 2);
  const sy = Math.floor((sourceHeight - side) / 2);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { alpha: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(image, sx, sy, side, side, 0, 0, size, size);
  if (colorLevels < 256) {
    const pixels = ctx.getImageData(0, 0, size, size);
    const step = 255 / (colorLevels - 1);
    for (let i = 0; i < pixels.data.length; i += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        pixels.data[i + channel] = Math.round(Math.round(pixels.data[i + channel] / step) * step);
      }
    }
    ctx.putImageData(pixels, 0, 0);
  }
  return canvas.toDataURL("image/png");
}

async function compressProfilePNG(file) {
  const image = await decodePNG(file);
  try {
    for (const size of [512, 448, 384, 320, 256, 224, 192, 160, 128, 96]) {
      for (const levels of [256, 128, 64, 32]) {
        const dataUrl = drawAvatarPNG(image, size, levels);
        if (dataUrl.length <= AVATAR_MAX_DATA_URL_CHARS) {
          const base64 = dataUrl.slice("data:image/png;base64,".length);
          const byteSize = Math.floor(base64.length * 3 / 4) -
            (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);
          return { dataUrl, width: size, height: size, byteSize };
        }
        if (size > 256 && levels === 256) break; // primero bajar tamaño; cuantizar solo si hace falta
      }
    }
  } finally {
    image.close?.();
  }
  throw new Error(t("photo_too_large"));
}

async function saveAvatarData(avatar) {
  if (!db || !state.currentUser || !validAvatarData(avatar)) throw new Error(t("invalid_png"));
  const uid = state.currentUser.uid;
  const data = {
    dataUrl: avatar.dataUrl,
    mimeType: "image/png",
    width: Number(avatar.width),
    height: Number(avatar.height),
    byteSize: Number(avatar.byteSize) || Math.floor(avatar.dataUrl.length * 3 / 4),
    updatedAtMs: Date.now(),
    serverUpdatedAt: serverTimestamp()
  };
  await setDoc(avatarRef(uid), data);
  const fotoPath = `users/${uid}/private/avatar`;
  const profileRef = doc(db, "users", uid);
  if (state.profile) {
    await updateDoc(profileRef, { fotoURL: null, fotoPath, actualizadoEn: serverTimestamp() });
  } else {
    await setDoc(profileRef, {
      fotoURL: null, fotoPath,
      creadoEn: serverTimestamp(), actualizadoEn: serverTimestamp()
    });
  }
  state.avatar = data;
  state.profile = { ...(state.profile || {}), fotoURL: null, fotoPath };
}

async function uploadProfilePhoto(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file || !state.currentUser || !db) return;
  const status = document.getElementById("profile-status");
  try {
    if (file.size > AVATAR_MAX_ORIGINAL_BYTES) throw new Error(t("photo_too_large"));
    if (!(await readPNGHeader(file))) throw new Error(t("invalid_png"));
    if (status) status.textContent = t("loading");
    await saveAvatarData(await compressProfilePNG(file));
    renderProfile();
    if (status) status.textContent = t("photo_updated");
    showToast(t("photo_updated"));
  } catch (err) {
    if (status) status.textContent = err?.message || t("profile_error");
  }
}

async function removeProfilePhoto() {
  if (!state.currentUser || !db) return;
  const status = document.getElementById("profile-status");
  try {
    const uid = state.currentUser.uid;
    await deleteDoc(avatarRef(uid));
    if (state.profile) {
      await updateDoc(doc(db, "users", uid), {
        fotoURL: null,
        fotoPath: null,
        actualizadoEn: serverTimestamp()
      });
      state.profile = { ...state.profile, fotoURL: null, fotoPath: null };
    }
    state.avatar = null;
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
  state.role = token.claims.role || (state.isAdmin ? "admin" : state.profile?.role || "employee");
  document.getElementById("admin-tab-btn")?.classList.toggle("hidden", !state.isAdmin);
  renderSettingsAccount();
}

async function loadAdminUsers() {
  const box = document.getElementById("admin-users");
  const status = document.getElementById("admin-status");
  if (!box || !db || !state.isAdmin) return;
  box.innerHTML = `<p class="text-xs text-slate-400">${escapeHTML(t("loading"))}</p>`;
  try {
    const snap = await getDocs(collection(db, "users"));
    state.adminUsers = snap.docs.map((item) => ({ id: item.id, ...item.data() }));
    window.__cgAdminProfiles = Object.fromEntries(state.adminUsers.map((item) => [item.id, item]));
    renderAdminUsers();
    if (status) status.textContent = "";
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
  setValue("admin-role", data.role || "employee");
  setValue("admin-company", data.companyId || "");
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
      role: document.getElementById("admin-role")?.value || previous.role || "employee",
      companyId: document.getElementById("admin-company")?.value.trim() || previous.companyId || null,
      teamIds: Array.isArray(previous.teamIds) ? previous.teamIds : [],
      status: previous.status || "active",
      email: previous.email || null,
      fotoURL: previous.fotoURL || null,
      fotoPath: previous.fotoPath || null,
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


// ---------- v9: preferencias, sincronización y funciones completas ----------
const APP_VERSION = "10.0.0";
const FCM_VAPID_KEY = ""; // Pega aquí la clave VAPID pública de Firebase Cloud Messaging.
const DEFAULT_PREFERENCES = {
  theme: "dark", vision: "none", fontSize: "normal", reduceMotion: false,
  language: "es", currency: "PLN", timezone: "auto", hourFormat: "12",
  weekStart: "monday", country: "PL", gpsEnabled: false,
  notifications: { clock: true, alarms: true, chat: true },
  customHolidays: [], updatedAtMs: 0
};
const DEFAULT_JOB = {
  id: "default", name: "Trabajo principal", company: "", project: "",
  rate: 0, currency: "PLN", country: "PL", overtimeThreshold: 8,
  overtimeMultiplier: 1, nightMultiplier: 1, weekendMultiplier: 1,
  holidayMultiplier: 1, nightStart: 22, nightEnd: 6, teamId: "",
  active: true, updatedAtMs: 0
};

function deepMergePreferences(value = {}) {
  return {
    ...DEFAULT_PREFERENCES,
    ...(value || {}),
    notifications: { ...DEFAULT_PREFERENCES.notifications, ...(value?.notifications || {}) },
    customHolidays: Array.isArray(value?.customHolidays) ? value.customHolidays : []
  };
}
function loadPreferences() {
  return deepMergePreferences(loadJSON("cg_preferences_v9", {}));
}
function savePreferencesLocal() {
  localStorage.setItem("cg_preferences_v9", JSON.stringify(state.preferences));
}
function resolvedTheme() {
  if (state.preferences.theme !== "auto") return state.preferences.theme;
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}
function applyPreferences() {
  const prefs = state.preferences;
  document.documentElement.dataset.theme = resolvedTheme();
  document.documentElement.dataset.vision = prefs.vision || "none";
  document.documentElement.dataset.font = prefs.fontSize || "normal";
  document.documentElement.dataset.motion = prefs.reduceMotion ? "reduced" : "full";
  state.currency = prefs.currency || state.currency;
  state.timezone = prefs.timezone || "auto";
  const setValue = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
  const setChecked = (id, value) => { const el = document.getElementById(id); if (el) el.checked = Boolean(value); };
  setValue("pref-theme", prefs.theme);
  setValue("pref-vision", prefs.vision);
  setValue("pref-font", prefs.fontSize);
  setChecked("pref-reduce-motion", prefs.reduceMotion);
  setValue("settings-lang", window.currentLanguage ? window.currentLanguage() : prefs.language);
  setValue("pref-currency", prefs.currency);
  setValue("pref-timezone", prefs.timezone);
  setValue("timezone-selector", ["auto", "Europe/Warsaw", "America/Bogota", "Europe/Madrid"].includes(prefs.timezone) ? prefs.timezone : "auto");
  setValue("pref-hour-format", prefs.hourFormat);
  setValue("pref-week-start", prefs.weekStart);
  setValue("pref-country", prefs.country);
  setChecked("pref-notify-clock", prefs.notifications.clock);
  setChecked("pref-notify-alarms", prefs.notifications.alarms);
  setChecked("pref-notify-chat", prefs.notifications.chat);
  setChecked("pref-gps", prefs.gpsEnabled);
  setChecked("pref-analytics", localStorage.getItem("cg_analytics_consent") === "granted");
  const version = document.getElementById("app-version");
  if (version) version.textContent = APP_VERSION;
  document.querySelectorAll(".curr-btn").forEach((btn) => {
    btn.classList.toggle("bg-cyan-500/20", btn.dataset.curr === state.currency);
    btn.classList.toggle("text-cyan-200", btn.dataset.curr === state.currency);
  });
  document.querySelectorAll(".active-curr-symbol").forEach((el) => {
    el.textContent = CURRENCY_SYMBOL[state.currency] || state.currency;
  });
  updateClock();
}
async function setPreference(key, value) {
  state.preferences[key] = value;
  state.preferences.updatedAtMs = Date.now();
  savePreferencesLocal();
  applyPreferences();
  if (key === "weekStart" || key === "country") renderCalendar();
  if (key === "hourFormat") updateClock();
  await syncPreferences();
}
async function setNotificationPreference(key, value) {
  state.preferences.notifications[key] = Boolean(value);
  state.preferences.updatedAtMs = Date.now();
  savePreferencesLocal();
  await syncPreferences();
}
function setAnalyticsPreference(granted) {
  setAnalyticsConsent(Boolean(granted));
  applyPreferences();
}
function populateTimezoneOptions() {
  const select = document.getElementById("pref-timezone");
  if (!select || select.options.length) return;
  const zones = ["auto", "Europe/Warsaw", "Europe/Madrid", "America/Bogota",
    ...(Intl.supportedValuesOf ? Intl.supportedValuesOf("timeZone") : ["UTC"])];
  select.innerHTML = [...new Set(zones)].map((zone) =>
    `<option value="${escapeHTML(zone)}">${escapeHTML(zone === "auto" ? t("auto") : zone)}</option>`
  ).join("");
  select.value = state.preferences.timezone;
}

function makeId(prefix = "id") {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
function stableHash(value) {
  let hash = 2166136261;
  for (const ch of String(value)) {
    hash ^= ch.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}
function ensureItemIds(items, prefix) {
  return (Array.isArray(items) ? items : []).map((item, index) => ({
    ...item,
    id: item.id || `${prefix}-legacy-${stableHash(JSON.stringify(item))}-${index}`,
    updatedAtMs: Number(item.updatedAtMs) || 0
  }));
}
function normalizeLocalData() {
  if (!state.entries || typeof state.entries !== "object" || Array.isArray(state.entries)) state.entries = {};
  const normalizedEntries = {};
  Object.entries(state.entries).forEach(([key, entry]) => {
    if (!entry || typeof entry !== "object") return;
    const date = entry.date || key.slice(0, 10);
    const jobId = entry.jobId || "default";
    const id = entry.id || `${date}__${jobId}`;
    normalizedEntries[id] = {
      ...entry, id, date, jobId,
      type: entry.type || "work",
      breakMinutes: Number(entry.breakMinutes) || 0,
      updatedAtMs: Number(entry.updatedAtMs) || 0
    };
  });
  state.entries = normalizedEntries;
  state.notes = ensureItemIds(state.notes, "note");
  state.alarms = ensureItemIds(state.alarms, "alarm");
  state.feedback = ensureItemIds(state.feedback, "feedback");
  state.shifts = ensureItemIds(state.shifts, "shift");
  if (!state.chatMessages || typeof state.chatMessages !== "object" || Array.isArray(state.chatMessages)) {
    state.chatMessages = { public: [] };
  }
  Object.keys(state.chatMessages).forEach((room) => {
    state.chatMessages[room] = ensureItemIds(state.chatMessages[room], "msg");
  });
  if (!Array.isArray(state.jobs) || !state.jobs.length) state.jobs = [{ ...DEFAULT_JOB }];
  if (!state.jobs.some((job) => job.id === state.selectedJobId)) {
    state.selectedJobId = state.jobs[0].id;
  }
}
function localKey(name) {
  const uid = state.currentUser?.uid;
  return uid ? `cg_${name}_${uid}` : `cg_${name}`;
}
function persistLocalData() {
  normalizeLocalData();
  localStorage.setItem(localKey("entries"), JSON.stringify(state.entries));
  localStorage.setItem(localKey("notes"), JSON.stringify(state.notes));
  localStorage.setItem(localKey("alarms"), JSON.stringify(state.alarms));
  localStorage.setItem(localKey("feedback"), JSON.stringify(state.feedback));
  localStorage.setItem(localKey("chat"), JSON.stringify(state.chatMessages));
  localStorage.setItem(localKey("jobs"), JSON.stringify(state.jobs));
  localStorage.setItem(localKey("shifts"), JSON.stringify(state.shifts));
  localStorage.setItem("cg_selected_job", state.selectedJobId || "default");
  if (state.currentUser?.uid && localStorage.getItem("cg_local_owner_uid") === state.currentUser.uid) {
    // Espejo legacy para no perder compatibilidad con copias anteriores.
    localStorage.setItem("cg_entries", JSON.stringify(state.entries));
    localStorage.setItem("cg_notes", JSON.stringify(state.notes));
    localStorage.setItem("cg_alarms", JSON.stringify(state.alarms));
    localStorage.setItem("cg_feedback", JSON.stringify(state.feedback));
    localStorage.setItem("cg_chat", JSON.stringify(state.chatMessages));
  }
}
function loadLocalDataForUser(uid) {
  const owner = localStorage.getItem("cg_local_owner_uid");
  const useLegacy = !owner || owner === uid;
  if (!owner) localStorage.setItem("cg_local_owner_uid", uid);
  const read = (name, fallback) => {
    const scoped = localStorage.getItem(`cg_${name}_${uid}`);
    if (scoped != null) {
      try { return JSON.parse(scoped) ?? fallback; } catch { return fallback; }
    }
    return useLegacy ? loadJSON(`cg_${name}`, fallback) : fallback;
  };
  state.entries = read("entries", {});
  state.notes = read("notes", []);
  state.alarms = read("alarms", []);
  state.feedback = read("feedback", []);
  state.chatMessages = read("chat", { public: [] });
  state.jobs = read("jobs", [{ ...DEFAULT_JOB }]);
  state.shifts = read("shifts", []);
  state.selectedJobId = localStorage.getItem("cg_selected_job") || "default";
  normalizeLocalData();
  persistLocalData();
}
function clearUserMemory() {
  stopSyncListeners();
  state.profile = null;
  state.avatar = null;
  state.entries = {};
  state.notes = [];
  state.alarms = [];
  state.feedback = [];
  state.chatMessages = { public: [] };
  state.jobs = [{ ...DEFAULT_JOB }];
  state.shifts = [];
  state.teams = [];
  state.invitations = [];
  state.adminUsers = [];
  state.role = "employee";
  state.selectedJobId = "default";
}

function setSyncStatus(status) {
  state.syncStatus = status;
  const el = document.getElementById("sync-status");
  if (el) el.textContent = t(status === "online" ? "sync_online"
    : status === "offline" ? "sync_offline"
    : status === "error" ? "sync_error" : "sync_pending");
}
function userCollection(name) {
  return collection(db, "users", state.currentUser.uid, name);
}
function cleanForFirestore(value) {
  return JSON.parse(JSON.stringify(value ?? null, (_key, val) => val === undefined ? null : val));
}
async function syncDocument(collectionName, id, data) {
  if (!db || !state.currentUser || !id) return false;
  try {
    await setDoc(doc(userCollection(collectionName), id), {
      ...cleanForFirestore(data),
      ownerUid: state.currentUser.uid,
      updatedAtMs: Number(data.updatedAtMs) || Date.now(),
      serverUpdatedAt: serverTimestamp()
    }, { merge: true });
    setSyncStatus(navigator.onLine ? "online" : "offline");
    return true;
  } catch (_) {
    setSyncStatus(navigator.onLine ? "error" : "offline");
    return false;
  }
}
async function syncTombstone(collectionName, id, extra = {}) {
  return syncDocument(collectionName, id, {
    ...extra, id, deleted: true, deletedAtMs: Date.now(), updatedAtMs: Date.now()
  });
}
async function syncPreferences() {
  if (!db || !state.currentUser) return false;
  try {
    await setDoc(doc(userCollection("preferences"), "settings"), {
      ...cleanForFirestore(state.preferences),
      ownerUid: state.currentUser.uid,
      serverUpdatedAt: serverTimestamp()
    }, { merge: true });
    return true;
  } catch (_) {
    setSyncStatus(navigator.onLine ? "error" : "offline");
    return false;
  }
}
function mergeRemoteItems(localItems, remoteItems) {
  const byId = new Map((localItems || []).map((item) => [item.id, item]));
  (remoteItems || []).forEach((remote) => {
    const local = byId.get(remote.id);
    if (!local || Number(remote.updatedAtMs || 0) >= Number(local.updatedAtMs || 0)) {
      if (remote.deleted) byId.delete(remote.id);
      else byId.set(remote.id, remote);
    }
  });
  return [...byId.values()];
}
function renderAllData() {
  normalizeLocalData();
  renderJobSelectors();
  renderCalendar();
  selectDay(state.selectedDay);
  updateKPIs();
  renderNotes();
  renderAlarms();
  renderFeedback();
  renderChatMessages();
  renderEmployerReportSheet();
  renderWork();
  renderSettingsAccount();
}
async function migrateAndMergeCollection(name, localItems, apply) {
  const snap = await getDocs(userCollection(name));
  const remote = snap.docs.map((item) => ({ id: item.id, ...item.data() }));
  const merged = mergeRemoteItems(localItems, remote);
  apply(merged);
  const remoteById = new Map(remote.map((item) => [item.id, item]));
  await Promise.all(merged.map(async (item) => {
    const existing = remoteById.get(item.id);
    if (!existing || Number(item.updatedAtMs || 0) > Number(existing.updatedAtMs || 0)) {
      await syncDocument(name, item.id, item);
    }
  }));
  return merged;
}
function listenCollection(name, apply) {
  const unsubscribe = onSnapshot(userCollection(name), (snap) => {
    const remote = snap.docs.map((item) => ({ id: item.id, ...item.data() }));
    apply(remote);
    persistLocalData();
    renderAllData();
    setSyncStatus(navigator.onLine ? "online" : "offline");
  }, () => setSyncStatus(navigator.onLine ? "error" : "offline"));
  state.syncUnsubscribers.push(unsubscribe);
}
function stopSyncListeners() {
  (state.syncUnsubscribers || []).forEach((unsubscribe) => {
    try { unsubscribe(); } catch (_) {}
  });
  state.syncUnsubscribers = [];
}
async function startSync() {
  if (!db || !state.currentUser) return;
  stopSyncListeners();
  setSyncStatus(navigator.onLine ? "pending" : "offline");
  try {
    const prefSnap = await getDoc(doc(userCollection("preferences"), "settings"));
    if (prefSnap.exists()) {
      const remote = deepMergePreferences(prefSnap.data());
      if (Number(remote.updatedAtMs || 0) > Number(state.preferences.updatedAtMs || 0)) {
        state.preferences = remote;
        savePreferencesLocal();
        if (remote.language && window.changeLanguage) changeLanguage(remote.language);
        applyPreferences();
      } else {
        await syncPreferences();
      }
    } else {
      await syncPreferences();
    }

    await migrateAndMergeCollection("jobs", state.jobs, (items) => { state.jobs = items.length ? items : [{ ...DEFAULT_JOB }]; });
    const entryItems = Object.values(state.entries);
    await migrateAndMergeCollection("entries", entryItems, (items) => {
      state.entries = Object.fromEntries(items.map((item) => [item.id, item]));
    });
    await migrateAndMergeCollection("notes", state.notes, (items) => { state.notes = items; });
    await migrateAndMergeCollection("alarms", state.alarms, (items) => { state.alarms = items; });
    await migrateAndMergeCollection("feedback", state.feedback, (items) => { state.feedback = items; });
    await migrateAndMergeCollection("shifts", state.shifts, (items) => { state.shifts = items; });

    // Chat propio (DM) y chat público compartido.
    const ownChat = Object.entries(state.chatMessages)
      .filter(([room]) => room !== "public")
      .flatMap(([roomId, messages]) => messages.map((message) => ({ ...message, roomId })));
    await migrateAndMergeCollection("chatMessages", ownChat, (items) => {
      const publicMessages = state.chatMessages.public || [];
      state.chatMessages = { public: publicMessages };
      items.forEach((item) => {
        if (!state.chatMessages[item.roomId]) state.chatMessages[item.roomId] = [];
        state.chatMessages[item.roomId].push(item);
      });
    });
    await migratePublicChat();

    persistLocalData();
    renderAllData();

    listenCollection("jobs", (remote) => { state.jobs = mergeRemoteItems(state.jobs, remote); });
    listenCollection("entries", (remote) => {
      const merged = mergeRemoteItems(Object.values(state.entries), remote);
      state.entries = Object.fromEntries(merged.map((item) => [item.id, item]));
    });
    listenCollection("notes", (remote) => { state.notes = mergeRemoteItems(state.notes, remote); });
    listenCollection("alarms", (remote) => { state.alarms = mergeRemoteItems(state.alarms, remote); });
    listenCollection("feedback", (remote) => { state.feedback = mergeRemoteItems(state.feedback, remote); });
    listenCollection("shifts", (remote) => { state.shifts = mergeRemoteItems(state.shifts, remote); });
    listenCollection("chatMessages", (remote) => {
      const publicMessages = state.chatMessages.public || [];
      const own = Object.entries(state.chatMessages)
        .filter(([room]) => room !== "public")
        .flatMap(([roomId, messages]) => messages.map((message) => ({ ...message, roomId })));
      const merged = mergeRemoteItems(own, remote);
      state.chatMessages = { public: publicMessages };
      merged.forEach((item) => {
        if (!state.chatMessages[item.roomId]) state.chatMessages[item.roomId] = [];
        state.chatMessages[item.roomId].push(item);
      });
    });

    const prefUnsubscribe = onSnapshot(doc(userCollection("preferences"), "settings"), (snap) => {
      if (!snap.exists()) return;
      const remote = deepMergePreferences(snap.data());
      if (Number(remote.updatedAtMs || 0) > Number(state.preferences.updatedAtMs || 0)) {
        state.preferences = remote;
        savePreferencesLocal();
        applyPreferences();
        renderCalendar();
      }
    }, () => {});
    state.syncUnsubscribers.push(prefUnsubscribe);

    const publicQuery = query(
      collection(db, "chatRooms", "public", "messages"),
      orderBy("clientAtMs", "asc"),
      limit(200)
    );
    const publicUnsubscribe = onSnapshot(publicQuery, (snap) => {
      const previousCount = state.chatMessages.public?.length || 0;
      state.chatMessages.public = snap.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter((item) => !item.deleted);
      persistLocalData();
      renderChatMessages();
      const latest = state.chatMessages.public[state.chatMessages.public.length - 1];
      if (state.preferences.notifications.chat && latest && latest.senderUid !== state.currentUser.uid
          && state.chatMessages.public.length > previousCount && document.hidden) {
        notifyLocal(t("tab_chat"), latest.text || "");
      }
    }, () => {});
    state.syncUnsubscribers.push(publicUnsubscribe);

    await loadTeamsAndInvitations();
    setSyncStatus(navigator.onLine ? "online" : "offline");
  } catch (_) {
    setSyncStatus(navigator.onLine ? "error" : "offline");
  }
}
async function migratePublicChat() {
  if (!db || !state.currentUser) return;
  const local = state.chatMessages.public || [];
  await Promise.all(local.map(async (message) => {
    if (message.senderUid && message.senderUid !== state.currentUser.uid) return;
    const id = message.id || `msg-legacy-${stableHash(JSON.stringify(message))}`;
    await setDoc(doc(db, "chatRooms", "public", "messages", id), {
      id,
      senderUid: state.currentUser.uid,
      senderName: state.authDisplayName || t("user"),
      text: String(message.text || "").slice(0, 1000),
      status: message.status || state.userStatus,
      at: message.at || "",
      clientAtMs: Number(message.clientAtMs || message.updatedAtMs) || Date.now(),
      updatedAtMs: Number(message.updatedAtMs) || Date.now(),
      migrated: true,
      serverCreatedAt: serverTimestamp()
    }, { merge: true }).catch(() => {});
  }));
}
async function syncTeamEntry(entry) {
  if (!db || !state.currentUser || !entry?.teamId) return;
  const id = `${state.currentUser.uid}__${entry.id}`;
  await setDoc(doc(db, "teams", entry.teamId, "timeEntries", id), {
    ...cleanForFirestore(entry),
    id,
    entryId: entry.id,
    uid: state.currentUser.uid,
    ownerUid: state.currentUser.uid,
    serverUpdatedAt: serverTimestamp()
  }, { merge: true }).catch(() => {});
}

function currentJob() {
  return state.jobs.find((job) => job.id === state.selectedJobId) || state.jobs[0] || { ...DEFAULT_JOB };
}
function jobById(id) {
  return state.jobs.find((job) => job.id === id) || { ...DEFAULT_JOB, id: id || "default" };
}
function entryIdFor(date, jobId = state.selectedJobId) {
  return `${date}__${jobId || "default"}`;
}
function getEntry(date, jobId = state.selectedJobId) {
  return state.entries[entryIdFor(date, jobId)] ||
    (jobId === "default" ? state.entries[date] : null) || null;
}
function payrollForEntry(entry) {
  const job = jobById(entry?.jobId || "default");
  return calculateEntryPay(entry || {}, job, {
    country: entry?.country || job.country || state.preferences.country,
    customHolidays: state.preferences.customHolidays
  });
}
function renderJobSelectors() {
  normalizeLocalData();
  const options = state.jobs.map((job) =>
    `<option value="${escapeHTML(job.id)}">${escapeHTML(job.name || t("job"))}${job.company ? ` · ${escapeHTML(job.company)}` : ""}</option>`
  ).join("");
  ["entry-job", "shift-job"].forEach((id) => {
    const select = document.getElementById(id);
    if (select) {
      select.innerHTML = options;
      select.value = state.selectedJobId;
    }
  });
  const teamSelect = document.getElementById("job-team");
  if (teamSelect) {
    teamSelect.innerHTML = `<option value="">—</option>` + state.teams.map((team) =>
      `<option value="${escapeHTML(team.id)}">${escapeHTML(team.name)}</option>`
    ).join("");
  }
  const inviteTeam = document.getElementById("invite-team");
  if (inviteTeam) {
    inviteTeam.innerHTML = state.teams.map((team) =>
      `<option value="${escapeHTML(team.id)}">${escapeHTML(team.name)}</option>`
    ).join("");
  }
}
function selectEntryJob(jobId) {
  state.selectedJobId = jobId || "default";
  localStorage.setItem("cg_selected_job", state.selectedJobId);
  renderJobSelectors();
  renderCalendar();
  selectDay(state.selectedDay);
}
async function saveJob(event) {
  event.preventDefault();
  const id = document.getElementById("job-id")?.value || makeId("job");
  const existing = state.jobs.find((job) => job.id === id) || {};
  const job = {
    ...existing,
    id,
    name: document.getElementById("job-name")?.value.trim() || t("job"),
    company: document.getElementById("job-company")?.value.trim() || "",
    project: document.getElementById("job-project")?.value.trim() || "",
    rate: parseFloat(document.getElementById("job-rate")?.value) || 0,
    currency: document.getElementById("job-currency")?.value || state.currency,
    country: document.getElementById("job-country")?.value || state.preferences.country,
    overtimeThreshold: parseFloat(document.getElementById("job-overtime-threshold")?.value) || 8,
    overtimeMultiplier: parseFloat(document.getElementById("job-overtime-multiplier")?.value) || 1,
    nightMultiplier: parseFloat(document.getElementById("job-night-multiplier")?.value) || 1,
    weekendMultiplier: parseFloat(document.getElementById("job-weekend-multiplier")?.value) || 1,
    holidayMultiplier: parseFloat(document.getElementById("job-holiday-multiplier")?.value) || 1,
    teamId: document.getElementById("job-team")?.value || "",
    active: true,
    updatedAtMs: Date.now()
  };
  const index = state.jobs.findIndex((item) => item.id === id);
  if (index >= 0) state.jobs[index] = job; else state.jobs.push(job);
  state.selectedJobId = id;
  persistLocalData();
  await syncDocument("jobs", id, job);
  event.target.reset();
  document.getElementById("job-id").value = "";
  renderAllData();
  showToast(t("job_saved"));
}
function editJob(id) {
  const job = jobById(id);
  const setValue = (elementId, value) => {
    const el = document.getElementById(elementId);
    if (el) el.value = value ?? "";
  };
  setValue("job-id", job.id);
  setValue("job-name", job.name);
  setValue("job-company", job.company);
  setValue("job-project", job.project);
  setValue("job-rate", job.rate);
  setValue("job-currency", job.currency || "PLN");
  setValue("job-country", job.country || "PL");
  setValue("job-overtime-threshold", job.overtimeThreshold ?? 8);
  setValue("job-overtime-multiplier", job.overtimeMultiplier ?? 1);
  setValue("job-night-multiplier", job.nightMultiplier ?? 1);
  setValue("job-weekend-multiplier", job.weekendMultiplier ?? 1);
  setValue("job-holiday-multiplier", job.holidayMultiplier ?? 1);
  setValue("job-team", job.teamId || "");
  switchTab("work");
}
async function deleteJob(id) {
  if (id === "default") return;
  state.jobs = state.jobs.filter((job) => job.id !== id);
  if (state.selectedJobId === id) state.selectedJobId = "default";
  persistLocalData();
  await syncTombstone("jobs", id);
  renderAllData();
}
async function saveShift(event) {
  event.preventDefault();
  const shift = {
    id: makeId("shift"),
    date: document.getElementById("shift-date")?.value || "",
    jobId: document.getElementById("shift-job")?.value || state.selectedJobId,
    start: document.getElementById("shift-start")?.value || "",
    end: document.getElementById("shift-end")?.value || "",
    note: document.getElementById("shift-note")?.value.trim() || "",
    updatedAtMs: Date.now()
  };
  state.shifts.push(shift);
  persistLocalData();
  await syncDocument("shifts", shift.id, shift);
  event.target.reset();
  renderWork();
  showToast(t("shift_saved"));
}
async function deleteShift(id) {
  state.shifts = state.shifts.filter((shift) => shift.id !== id);
  persistLocalData();
  await syncTombstone("shifts", id);
  renderWork();
}
async function saveCustomHoliday(event) {
  event.preventDefault();
  const holiday = {
    date: document.getElementById("holiday-date")?.value || "",
    name: document.getElementById("holiday-name")?.value.trim() || t("type_holiday")
  };
  if (!holiday.date) return;
  state.preferences.customHolidays = [
    ...state.preferences.customHolidays.filter((item) => item.date !== holiday.date),
    holiday
  ].sort((a, b) => a.date.localeCompare(b.date));
  state.preferences.updatedAtMs = Date.now();
  savePreferencesLocal();
  await syncPreferences();
  event.target.reset();
  renderWork();
  renderCalendar();
  showToast(t("saved"));
}
async function deleteCustomHoliday(date) {
  state.preferences.customHolidays = state.preferences.customHolidays.filter((item) => item.date !== date);
  state.preferences.updatedAtMs = Date.now();
  savePreferencesLocal();
  await syncPreferences();
  renderWork();
  renderCalendar();
}
function renderWork() {
  renderJobSelectors();
  const jobsList = document.getElementById("jobs-list");
  if (jobsList) {
    jobsList.innerHTML = state.jobs.map((job) => `
      <div class="cg-list-item">
        <strong>${escapeHTML(job.name || t("job"))}</strong>
        <span class="cg-muted"> · ${escapeHTML(job.company || "")} ${escapeHTML(job.project || "")} · ${escapeHTML(formatMoney(job.rate || 0))}/h</span>
        <div class="cg-actions">
          <button type="button" class="glass-btn rounded-xl px-2 py-1 text-xs" onclick="selectEntryJob('${escapeHTML(job.id)}')">${escapeHTML(t("select_user"))}</button>
          <button type="button" class="glass-btn rounded-xl px-2 py-1 text-xs" onclick="editJob('${escapeHTML(job.id)}')">${escapeHTML(t("settings"))}</button>
          ${job.id !== "default" ? `<button type="button" class="glass-btn rounded-xl px-2 py-1 text-xs text-rose-300" onclick="deleteJob('${escapeHTML(job.id)}')">${escapeHTML(t("delete"))}</button>` : ""}
        </div>
      </div>`).join("");
  }
  const shiftsList = document.getElementById("shifts-list");
  if (shiftsList) {
    shiftsList.innerHTML = [...state.shifts]
      .sort((a, b) => `${a.date} ${a.start}`.localeCompare(`${b.date} ${b.start}`))
      .map((shift) => `<div class="cg-list-item"><strong>${escapeHTML(shift.date)}</strong> ${escapeHTML(shift.start)}–${escapeHTML(shift.end)} · ${escapeHTML(jobById(shift.jobId).name || "")} ${escapeHTML(shift.note || "")}
        <button type="button" class="glass-btn rounded-xl px-2 py-1 text-xs text-rose-300" onclick="deleteShift('${escapeHTML(shift.id)}')">${escapeHTML(t("delete"))}</button></div>`)
      .join("") || `<p class="cg-muted">${escapeHTML(t("no_records"))}</p>`;
  }
  const holidaysList = document.getElementById("holidays-list");
  if (holidaysList) {
    holidaysList.innerHTML = state.preferences.customHolidays.map((holiday) =>
      `<div class="cg-list-item"><strong>${escapeHTML(holiday.date)}</strong> · ${escapeHTML(holiday.name || "")}
       <button type="button" class="glass-btn rounded-xl px-2 py-1 text-xs text-rose-300" onclick="deleteCustomHoliday('${escapeHTML(holiday.date)}')">${escapeHTML(t("delete"))}</button></div>`
    ).join("") || `<p class="cg-muted">${escapeHTML(t("no_records"))}</p>`;
  }
  const teamsList = document.getElementById("teams-list");
  if (teamsList) {
    teamsList.innerHTML = state.teams.map((team) =>
      `<div class="cg-list-item"><strong>${escapeHTML(team.name)}</strong> · ${escapeHTML(t(`role_${team.myRole || "employee"}`))}<br><span class="cg-muted">${escapeHTML(team.id)}</span></div>`
    ).join("") || `<p class="cg-muted">${escapeHTML(t("no_teams"))}</p>`;
  }
  const invitationsList = document.getElementById("invitations-list");
  if (invitationsList) {
    invitationsList.innerHTML = state.invitations.map((invite) =>
      `<div class="cg-list-item"><strong>${escapeHTML(invite.teamName || invite.teamId)}</strong> · ${escapeHTML(t(`role_${invite.role || "employee"}`))}
       <div class="cg-actions">
         <button type="button" class="glass-btn rounded-xl px-2 py-1 text-xs" onclick="respondInvitation('${escapeHTML(invite.teamId)}','${escapeHTML(invite.id)}',true)">${escapeHTML(t("accept_invite"))}</button>
         <button type="button" class="glass-btn rounded-xl px-2 py-1 text-xs" onclick="respondInvitation('${escapeHTML(invite.teamId)}','${escapeHTML(invite.id)}',false)">${escapeHTML(t("decline_invite"))}</button>
       </div></div>`
    ).join("") || `<p class="cg-muted">${escapeHTML(t("no_invitations"))}</p>`;
  }
}

async function loadTeamsAndInvitations() {
  if (!db || !state.currentUser) return;
  try {
    const memberSnap = await getDocs(query(
      collectionGroup(db, "members"),
      where("uid", "==", state.currentUser.uid)
    ));
    const teams = [];
    for (const memberDoc of memberSnap.docs) {
      const teamRef = memberDoc.ref.parent.parent;
      if (!teamRef) continue;
      const teamSnap = await getDoc(teamRef).catch(() => null);
      if (teamSnap?.exists()) {
        teams.push({ id: teamSnap.id, ...teamSnap.data(), myRole: memberDoc.data().role || "employee" });
      }
    }
    state.teams = teams;
    if (state.currentUser.email) {
      const inviteSnap = await getDocs(query(
        collectionGroup(db, "invites"),
        where("email", "==", state.currentUser.email.toLowerCase()),
        where("status", "==", "pending")
      ));
      state.invitations = inviteSnap.docs.map((item) => ({
        id: item.id,
        teamId: item.ref.parent.parent?.id || item.data().teamId,
        ...item.data()
      }));
    } else {
      state.invitations = [];
    }
    renderWork();
    renderJobSelectors();
  } catch (_) {
    // Equipos es opcional: un fallo aquí no debe romper el panel.
  }
}
async function createTeam(event) {
  event.preventDefault();
  if (!db || !state.currentUser) return;
  const status = document.getElementById("team-status");
  try {
    const teamRef = doc(collection(db, "teams"));
    const role = document.getElementById("team-type")?.value === "company" ? "company" : "admin";
    const team = {
      name: document.getElementById("team-name")?.value.trim() || t("teams"),
      type: document.getElementById("team-type")?.value || "team",
      ownerUid: state.currentUser.uid,
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
      serverCreatedAt: serverTimestamp()
    };
    await setDoc(teamRef, team);
    await setDoc(doc(db, "teams", teamRef.id, "members", state.currentUser.uid), {
      uid: state.currentUser.uid,
      email: state.currentUser.email || null,
      displayName: state.authDisplayName || "",
      role,
      joinedAtMs: Date.now(),
      serverJoinedAt: serverTimestamp()
    });
    event.target.reset();
    await loadTeamsAndInvitations();
    if (status) status.textContent = t("team_created");
    showToast(t("team_created"));
  } catch (_) {
    if (status) status.textContent = t("error_generic_action");
  }
}
async function inviteToTeam(event) {
  event.preventDefault();
  if (!db || !state.currentUser) return;
  const status = document.getElementById("team-status");
  try {
    const teamId = document.getElementById("invite-team")?.value;
    const team = state.teams.find((item) => item.id === teamId);
    if (!team) throw new Error("team");
    const inviteRef = doc(collection(db, "teams", teamId, "invites"));
    await setDoc(inviteRef, {
      teamId,
      teamName: team.name,
      email: document.getElementById("invite-email")?.value.trim().toLowerCase(),
      role: document.getElementById("invite-role")?.value || "employee",
      status: "pending",
      invitedBy: state.currentUser.uid,
      createdAtMs: Date.now(),
      expiresAtMs: Date.now() + 14 * 24 * 60 * 60 * 1000,
      serverCreatedAt: serverTimestamp()
    });
    event.target.reset();
    if (status) status.textContent = t("invite_created");
    showToast(t("invite_created"));
  } catch (_) {
    if (status) status.textContent = t("error_generic_action");
  }
}
async function respondInvitation(teamId, inviteId, accept) {
  if (!db || !state.currentUser) return;
  const status = document.getElementById("team-status");
  try {
    const inviteRef = doc(db, "teams", teamId, "invites", inviteId);
    const inviteSnap = await getDoc(inviteRef);
    if (!inviteSnap.exists()) throw new Error("invite");
    const invite = inviteSnap.data();
    if (accept) {
      await setDoc(doc(db, "teams", teamId, "members", state.currentUser.uid), {
        uid: state.currentUser.uid,
        email: state.currentUser.email || null,
        displayName: state.authDisplayName || "",
        role: invite.role || "employee",
        inviteId,
        joinedAtMs: Date.now(),
        serverJoinedAt: serverTimestamp()
      });
    }
    await updateDoc(inviteRef, {
      status: accept ? "accepted" : "declined",
      respondedBy: state.currentUser.uid,
      respondedAtMs: Date.now(),
      serverRespondedAt: serverTimestamp()
    });
    await loadTeamsAndInvitations();
    if (status) status.textContent = t(accept ? "invite_accepted" : "invite_declined");
  } catch (_) {
    if (status) status.textContent = t("error_generic_action");
  }
}

function providerNameFromId(providerId) {
  return {
    "google.com": "Google", "microsoft.com": "Microsoft",
    "facebook.com": "Facebook", "apple.com": "Apple",
    password: t("provider_email"), phone: t("provider_phone")
  }[providerId] || providerId;
}
function renderSettingsAccount() {
  const role = document.getElementById("account-role");
  if (role) role.textContent = t(`role_${state.role || "employee"}`);
  const box = document.getElementById("linked-providers");
  if (!box) return;
  const providers = state.currentUser?.providerData || [];
  box.innerHTML = providers.length ? providers.map((provider) =>
    `<div class="cg-list-item"><strong>${escapeHTML(providerNameFromId(provider.providerId))}</strong> · ${escapeHTML(t("linked"))}<br><span class="cg-muted">${escapeHTML(provider.email || provider.phoneNumber || provider.uid || "")}</span></div>`
  ).join("") : `<p class="cg-muted">${escapeHTML(t("not_linked"))}</p>`;
  applyPreferences();
}
function makeAuthProvider(providerName) {
  if (providerName === "Google") {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    return provider;
  }
  if (providerName === "Facebook") {
    const provider = new FacebookAuthProvider();
    provider.addScope("email"); provider.addScope("public_profile");
    return provider;
  }
  if (providerName === "Microsoft") {
    const provider = new OAuthProvider("microsoft.com");
    provider.addScope("email"); provider.addScope("profile");
    provider.setCustomParameters({ prompt: "select_account", tenant: "common" });
    return provider;
  }
  if (providerName === "Apple") {
    const provider = new OAuthProvider("apple.com");
    provider.addScope("email"); provider.addScope("name");
    return provider;
  }
  return null;
}
async function linkProvider(providerName) {
  const status = document.getElementById("account-status");
  if (!state.currentUser) return;
  try {
    const provider = makeAuthProvider(providerName);
    const useRedirect = window.matchMedia?.("(pointer: coarse)").matches || isInstalledApp();
    if (useRedirect) {
      sessionStorage.setItem("cg_link_provider", providerName);
      await linkWithRedirect(state.currentUser, provider);
      return;
    }
    await linkWithPopup(state.currentUser, provider);
    await state.currentUser.reload();
    renderSettingsAccount();
    if (status) status.textContent = t("provider_linked");
  } catch (err) {
    if (status) status.textContent = authErrorMessage(err);
  }
}
async function linkEmailPassword(event) {
  event.preventDefault();
  const status = document.getElementById("account-status");
  try {
    const credential = EmailAuthProvider.credential(
      document.getElementById("link-email")?.value.trim(),
      document.getElementById("link-password")?.value || ""
    );
    await linkWithCredential(state.currentUser, credential);
    await sendEmailVerification(state.currentUser).catch(() => {});
    await state.currentUser.reload();
    renderSettingsAccount();
    if (status) status.textContent = t("provider_linked");
  } catch (err) {
    if (status) status.textContent = authErrorMessage(err);
  }
}
async function linkPhone(event) {
  event.preventDefault();
  const status = document.getElementById("account-status");
  try {
    const code = document.getElementById("link-phone-code")?.value.trim();
    if (state.linkPhoneConfirmation && code) {
      const credential = PhoneAuthProvider.credential(state.linkPhoneConfirmation.verificationId, code);
      await linkWithCredential(state.currentUser, credential);
      state.linkPhoneConfirmation = null;
      await state.currentUser.reload();
      renderSettingsAccount();
      if (status) status.textContent = t("provider_linked");
      return;
    }
    const phone = normalizePhone(document.getElementById("link-phone")?.value);
    if (!state.recaptchaVerifier) {
      state.recaptchaVerifier = new RecaptchaVerifier(auth, "recaptcha-container", { size: "invisible" });
    }
    state.linkPhoneConfirmation = await linkWithPhoneNumber(state.currentUser, phone, state.recaptchaVerifier);
    if (status) status.textContent = t("msg_sms_sent");
  } catch (err) {
    resetRecaptcha();
    if (status) status.textContent = authErrorMessage(err);
  }
}
async function reauthenticateCurrentUser(password = "") {
  const user = state.currentUser;
  if (!user) throw new Error("auth");
  const providers = user.providerData.map((provider) => provider.providerId);
  if (providers.includes("password")) {
    if (!password || !user.email) throw new Error(t("current_password"));
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
    return;
  }
  const social = providers.find((id) => ["google.com", "microsoft.com", "facebook.com", "apple.com"].includes(id));
  if (social) {
    await reauthenticateWithPopup(user, makeAuthProvider(providerNameFromId(social)));
    return;
  }
  throw new Error(t("backend_pending"));
}
async function changePassword(event) {
  event.preventDefault();
  const status = document.getElementById("account-status");
  try {
    const current = document.getElementById("current-password")?.value || "";
    const next = document.getElementById("new-password")?.value || "";
    if (!state.currentUser?.providerData?.some((provider) => provider.providerId === "password")) {
      if (state.currentUser?.email) await sendPasswordResetEmail(auth, state.currentUser.email);
      if (status) status.textContent = t("msg_reset_sent");
      return;
    }
    await reauthenticateCurrentUser(current);
    await updatePassword(state.currentUser, next);
    event.target.reset();
    if (status) status.textContent = t("password_changed");
  } catch (err) {
    if (status) status.textContent = err?.code ? authErrorMessage(err) : (err?.message || t("error_generic_action"));
  }
}
function collectExportData() {
  return {
    app: "ChrosnoGlassPro",
    version: APP_VERSION,
    exportedAt: new Date().toISOString(),
    user: state.currentUser ? {
      uid: state.currentUser.uid,
      email: state.currentUser.email,
      phoneNumber: state.currentUser.phoneNumber,
      displayName: state.currentUser.displayName,
      providers: state.currentUser.providerData.map((provider) => provider.providerId),
      role: state.role
    } : null,
    profile: state.profile,
    avatar: validAvatarData(state.avatar) ? state.avatar : null,
    preferences: state.preferences,
    jobs: state.jobs,
    entries: Object.values(state.entries),
    notes: state.notes,
    alarms: state.alarms,
    feedback: state.feedback,
    shifts: state.shifts,
    chatMessages: state.chatMessages,
    teams: state.teams
  };
}
async function exportMyData() {
  const data = collectExportData();
  await downloadBlob(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" }),
    `chrosnoglasspro-datos-${new Date().toISOString().slice(0, 10)}.json`
  );
  showToast(t("data_exported"));
}
async function deleteCollectionDocs(name) {
  const snap = await getDocs(userCollection(name));
  await Promise.all(snap.docs.map((item) => deleteDoc(item.ref).catch(() => {})));
}
async function deleteMyAccount() {
  const status = document.getElementById("account-status");
  const confirmation = document.getElementById("delete-confirm")?.value.trim().toUpperCase();
  if (!["ELIMINAR", "DELETE", "LÖSCHEN", "ВИДАЛИТИ", "УДАЛИТЬ", "USUŃ"].includes(confirmation)) {
    if (status) status.textContent = t("confirm_delete");
    return;
  }
  if (!window.confirm(t("delete_account_help"))) return;
  try {
    await reauthenticateCurrentUser(document.getElementById("delete-password")?.value || "");
    const uid = state.currentUser.uid;
    for (const name of ["entries", "notes", "alarms", "feedback", "shifts", "jobs", "chatMessages", "preferences", "devices", "backups", "supportTickets"]) {
      await deleteCollectionDocs(name).catch(() => {});
    }
    await deleteDoc(avatarRef(uid)).catch(() => {});
    await deleteDoc(doc(db, "users", uid)).catch(() => {});
    stopSyncListeners();
    await deleteUser(state.currentUser);
    clearUserMemory();
    showAuthScreen();
    showToast(t("account_deleted"));
  } catch (err) {
    if (status) status.textContent = err?.code ? authErrorMessage(err) : (err?.message || t("error_generic_action"));
  }
}
async function createBackup() {
  const status = document.getElementById("backup-status");
  const data = collectExportData();
  try {
    await downloadBlob(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" }),
      `chrosnoglasspro-copia-${new Date().toISOString().slice(0, 10)}.json`
    );
    if (db && state.currentUser) {
      const payload = JSON.stringify(data);
      if (payload.length <= BACKUP_MAX_PAYLOAD_CHARS) {
        const id = makeId("backup");
        await syncDocument("backups", id, {
          id, payload, byteSize: new Blob([payload]).size,
          createdAtMs: Date.now(), updatedAtMs: Date.now(), version: APP_VERSION
        });
      }
      // Si no cabe con seguridad en un documento Firestore, la copia
      // descargada localmente sigue siendo la copia completa.
    }
    if (status) status.textContent = t("backup_done");
  } catch (_) {
    if (status) status.textContent = t("error_generic_action");
  }
}
async function restoreAvatarFromBackup(data) {
  if (!db || !state.currentUser || !validAvatarData(data?.avatar)) return;
  await saveAvatarData(data.avatar);
  renderProfile();
}
function mergeImportedData(data) {
  if (!data || data.app !== "ChrosnoGlassPro") throw new Error("invalid");
  if (data.preferences) state.preferences = deepMergePreferences({ ...state.preferences, ...data.preferences, updatedAtMs: Date.now() });
  state.jobs = mergeRemoteItems(state.jobs, data.jobs || []);
  const entries = mergeRemoteItems(Object.values(state.entries), data.entries || []);
  state.entries = Object.fromEntries(entries.map((item) => [item.id, item]));
  state.notes = mergeRemoteItems(state.notes, data.notes || []);
  state.alarms = mergeRemoteItems(state.alarms, data.alarms || []);
  state.feedback = mergeRemoteItems(state.feedback, data.feedback || []);
  state.shifts = mergeRemoteItems(state.shifts, data.shifts || []);
  if (data.chatMessages && typeof data.chatMessages === "object") {
    Object.entries(data.chatMessages).forEach(([room, messages]) => {
      state.chatMessages[room] = mergeRemoteItems(state.chatMessages[room] || [], messages || []);
    });
  }
  savePreferencesLocal();
  persistLocalData();
  applyPreferences();
  renderAllData();
}
async function uploadAllLocalData() {
  await syncPreferences();
  await Promise.all(state.jobs.map((item) => syncDocument("jobs", item.id, item)));
  await Promise.all(Object.values(state.entries).map((item) => syncDocument("entries", item.id, item)));
  await Promise.all(state.notes.map((item) => syncDocument("notes", item.id, item)));
  await Promise.all(state.alarms.map((item) => syncDocument("alarms", item.id, item)));
  await Promise.all(state.feedback.map((item) => syncDocument("feedback", item.id, item)));
  await Promise.all(state.shifts.map((item) => syncDocument("shifts", item.id, item)));
}
async function importBackup(event) {
  const status = document.getElementById("backup-status");
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  try {
    if (!window.confirm(t("restore_confirm"))) return;
    const data = JSON.parse(await file.text());
    mergeImportedData(data);
    await uploadAllLocalData();
    await restoreAvatarFromBackup(data);
    if (status) status.textContent = t("backup_done");
  } catch (_) {
    if (status) status.textContent = t("import_invalid");
  }
}
async function restoreLatestBackup() {
  const status = document.getElementById("backup-status");
  try {
    if (!db || !state.currentUser) throw new Error("backup");
    if (!window.confirm(t("restore_confirm"))) return;
    const snap = await getDocs(userCollection("backups"));
    const backups = snap.docs.map((item) => ({ id: item.id, ...item.data() }))
      .filter((item) => typeof item.payload === "string" &&
        item.payload.length <= BACKUP_MAX_PAYLOAD_CHARS && !item.deleted)
      .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
    if (!backups.length) throw new Error("backup");
    const data = JSON.parse(backups[0].payload);
    mergeImportedData(data);
    await uploadAllLocalData();
    await restoreAvatarFromBackup(data);
    if (status) status.textContent = t("backup_done");
  } catch (_) {
    if (status) status.textContent = t("import_invalid");
  }
}
async function reportProblem(event) {
  event.preventDefault();
  const ticket = {
    id: makeId("support"),
    text: document.getElementById("support-text")?.value.trim() || "",
    version: APP_VERSION,
    language: window.currentLanguage ? window.currentLanguage() : "es",
    status: "open",
    createdAtMs: Date.now(),
    updatedAtMs: Date.now()
  };
  await syncDocument("supportTickets", ticket.id, ticket);
  event.target.reset();
  const status = document.getElementById("app-status");
  if (status) status.textContent = t("support_sent");
  showToast(t("support_sent"));
}
function openLegal(kind) {
  const modal = document.getElementById("legal-modal");
  const title = document.getElementById("legal-title");
  const body = document.getElementById("legal-body");
  if (title) title.textContent = t(kind === "terms" ? "terms" : "privacy_policy");
  if (body) body.textContent = t(kind === "terms" ? "terms_body" : "privacy_body");
  modal?.classList.remove("hidden");
}
function closeLegal() {
  document.getElementById("legal-modal")?.classList.add("hidden");
}
async function checkForUpdates() {
  const status = document.getElementById("app-status");
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    await registration?.update();
    const response = await fetch(`./version.json?ts=${Date.now()}`, { cache: "no-store" });
    const data = response.ok ? await response.json() : {};
    const message = data.version && data.version !== APP_VERSION ? t("update_available") : t("up_to_date");
    if (status) status.textContent = message;
    showToast(message);
  } catch (_) {
    if (status) status.textContent = t("up_to_date");
  }
}
function notifyLocal(title, body) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try { new Notification(title, { body, icon: "./icon-192.png" }); } catch (_) {}
}
async function enableNotifications() {
  const status = document.getElementById("notification-status");
  if (!("Notification" in window)) {
    if (status) status.textContent = t("error_generic_action");
    return;
  }
  const permission = await Notification.requestPermission();
  if (status) status.textContent = t("notification_permission", { status: permission });
}
async function enablePushNotifications() {
  const status = document.getElementById("notification-status");
  if (!FCM_VAPID_KEY) {
    if (status) status.textContent = t("vapid_pending");
    return;
  }
  try {
    await enableNotifications();
    if (Notification.permission !== "granted") return;
    const { getMessaging, getToken, onMessage } = await import("firebase/messaging");
    const registration = await navigator.serviceWorker.register("./firebase-messaging-sw.js");
    const messaging = getMessaging(firebaseApp);
    const token = await getToken(messaging, { vapidKey: FCM_VAPID_KEY, serviceWorkerRegistration: registration });
    if (!token) throw new Error("token");
    const deviceId = stableHash(navigator.userAgent || "device");
    await syncDocument("devices", deviceId, {
      id: deviceId, fcmToken: token, platform: detectInstallPlatform(),
      updatedAtMs: Date.now()
    });
    onMessage(messaging, (payload) => {
      notifyLocal(payload.notification?.title || "ChrosnoGlassPro", payload.notification?.body || "");
    });
    if (status) status.textContent = t("saved");
  } catch (_) {
    if (status) status.textContent = t("error_generic_action");
  }
}
function checkAlarmsAndReminders() {
  if (!state.currentUser) return;
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const today = now.toISOString().slice(0, 10);
  if (state.preferences.notifications.alarms) {
    state.alarms.forEach((alarm) => {
      const key = `cg_alarm_fired_${alarm.id}_${today}_${hhmm}`;
      if (alarm.time === hhmm && alarm.enabled !== false && !sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, "1");
        notifyLocal(t("tab_alarms"), alarm.label || t("default_alarm"));
        showToast(alarm.label || t("default_alarm"));
      }
    });
  }
  if (state.preferences.notifications.clock) {
    state.shifts.filter((shift) => shift.date === today).forEach((shift) => {
      [shift.start, shift.end].forEach((time) => {
        const key = `cg_shift_fired_${shift.id}_${time}`;
        if (time === hhmm && !sessionStorage.getItem(key)) {
          sessionStorage.setItem(key, "1");
          notifyLocal(t("notify_clock"), `${shift.start}–${shift.end}`);
        }
      });
    });
  }
}

async function deleteNote(id) {
  state.notes = state.notes.filter((item) => item.id !== id);
  persistLocalData();
  await syncTombstone("notes", id);
  renderNotes();
}
async function deleteAlarm(id) {
  state.alarms = state.alarms.filter((item) => item.id !== id);
  persistLocalData();
  await syncTombstone("alarms", id);
  renderAlarms();
}
async function deleteFeedback(id) {
  state.feedback = state.feedback.filter((item) => item.id !== id);
  persistLocalData();
  await syncTombstone("feedback", id);
  renderFeedback();
}
function reportRows() {
  return monthEntries().map(([key, entry]) => {
    const payroll = payrollForEntry(entry);
    const job = jobById(entry.jobId || "default");
    return { key, entry, payroll, job };
  });
}
async function exportMonthExcel() {
  const prefix = `${state.year}-${String(state.month + 1).padStart(2, "0")}`;
  const headers = [t("csv_date"), t("csv_job"), t("csv_company"), t("csv_project"), t("csv_type"),
    t("csv_entry"), t("csv_exit"), t("csv_hours"), t("csv_break"), t("csv_overtime"),
    t("csv_night"), t("csv_rate"), t("csv_total"), t("csv_currency"), t("csv_payday"), t("csv_gps"), t("csv_note")];
  const rows = reportRows().map(({ entry, payroll, job }) => [
    entry.date, job.name || entry.jobName || "", job.company || entry.company || "",
    job.project || entry.project || "", t(`type_${entry.type || "work"}`),
    `${entry.start || ""} ${entry.startPeriod || ""}`.trim(),
    `${entry.end || ""} ${entry.endPeriod || ""}`.trim(),
    payroll.baseHours, payroll.breakMinutes, payroll.overtimeHours, payroll.nightHours,
    payroll.rate, payroll.total, entry.currency || job.currency || state.currency,
    entry.isPayday ? t("yes") : t("no"),
    entry.gps ? `${entry.gps.lat},${entry.gps.lng}` : "", entry.note || ""
  ]);
  const totals = reportTotals();
  rows.push([t("total_hours"), "", "", "", "", "", "", totals.hours, "", totals.overtimeHours,
    totals.nightHours, "", totals.total, state.currency, "", "", ""]);
  const xmlCell = (value) => {
    const type = typeof value === "number" ? "Number" : "String";
    return `<Cell><Data ss:Type="${type}">${escapeHTML(value)}</Data></Cell>`;
  };
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Worksheet ss:Name="ChrosnoGlassPro"><Table>
<Row>${headers.map(xmlCell).join("")}</Row>
${rows.map((row) => `<Row>${row.map(xmlCell).join("")}</Row>`).join("\n")}
</Table></Worksheet></Workbook>`;
  await downloadBlob(
    new Blob(["\ufeff" + xml], { type: "application/vnd.ms-excel;charset=utf-8" }),
    `chrosnoglasspro-${prefix}.xls`
  );
  showToast(t("saved"));
}
function renderAdminUsers() {
  const box = document.getElementById("admin-users");
  if (!box) return;
  const search = document.getElementById("admin-search")?.value.trim().toLowerCase() || "";
  const role = document.getElementById("admin-filter-role")?.value || "";
  const country = document.getElementById("admin-filter-country")?.value.trim().toUpperCase() || "";
  const users = (state.adminUsers || []).filter((user) => {
    const haystack = [user.id, user.nombre, user.apellidos, user.email, user.telefono, user.companyId]
      .filter(Boolean).join(" ").toLowerCase();
    return (!search || haystack.includes(search)) &&
      (!role || (user.role || "employee") === role) &&
      (!country || user.paisRegistro === country);
  });
  box.innerHTML = users.length ? users.map((user) => {
    const name = [user.nombre, user.apellidos].filter(Boolean).join(" ") || t("not_assigned");
    return `<div class="cg-list-item">
      <strong>${escapeHTML(name)}</strong> · ${escapeHTML(t(`role_${user.role || "employee"}`))} · ${escapeHTML(user.paisRegistro || "")}
      <br><span class="cg-muted">${escapeHTML(user.id)} ${escapeHTML(user.email || user.telefono || "")} ${escapeHTML(user.companyId || "")}</span>
      <div class="cg-actions"><button type="button" class="glass-btn rounded-xl px-3 py-1.5 text-xs" onclick="selectAdminUser('${escapeHTML(user.id)}')">${escapeHTML(t("select_user"))}</button></div>
    </div>`;
  }).join("") : `<p class="cg-muted">${escapeHTML(t("no_users"))}</p>`;
}
async function exportAdminUsers() {
  const rows = [[t("user_id"), t("first_name"), t("surnames"), t("phone_optional"),
    t("registration_country"), t("role"), t("company")]];
  (state.adminUsers || []).forEach((user) => rows.push([
    user.id, user.nombre || "", user.apellidos || "", user.telefono || "",
    user.paisRegistro || "", user.role || "employee", user.companyId || ""
  ]));
  const csv = rows.map((row) => row.map((cell) =>
    `"${String(cell).replace(/"/g, '""')}"`).join(";")).join("\r\n");
  await downloadBlob(
    new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }),
    `chrosnoglasspro-usuarios-${new Date().toISOString().slice(0, 10)}.csv`
  );
}

function refreshLocalizedUI() {
  state.preferences.language = window.currentLanguage ? window.currentLanguage() : state.preferences.language;
  savePreferencesLocal();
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
  populateTimezoneOptions();
  applyPreferences();
  renderWork();
  renderSettingsAccount();
  renderAdminUsers();
  setSyncStatus(state.syncStatus);
  const turnstileStatus = document.getElementById("turnstile-status");
  if (turnstileStatus && !turnstileStatus.classList.contains("hidden")) {
    turnstileStatus.textContent = t("turnstile_pending");
  }
}
document.addEventListener("cg:languagechange", refreshLocalizedUI);

function initApp() {
  state.preferences = loadPreferences();
  if (!state.preferences.language) state.preferences.language = window.currentLanguage ? window.currentLanguage() : "es";
  normalizeLocalData();
  populateTimezoneOptions();
  applyPreferences();
  renderJobSelectors();
  renderWork();
  window.addEventListener("online", () => setSyncStatus("online"));
  window.addEventListener("offline", () => setSyncStatus("offline"));
  setSyncStatus(navigator.onLine ? "pending" : "offline");
  setInterval(checkAlarmsAndReminders, 30000);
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
  saveAdminProfile, detectGPS, setAnalyticsConsent, renderEmployerReportSheet,
  setPreference, setNotificationPreference, setAnalyticsPreference,
  selectEntryJob, saveJob, editJob, deleteJob, saveShift, deleteShift,
  saveCustomHoliday, deleteCustomHoliday, createTeam, inviteToTeam,
  respondInvitation, linkProvider, linkEmailPassword, linkPhone,
  changePassword, exportMyData, deleteMyAccount, createBackup,
  importBackup, restoreLatestBackup, reportProblem, openLegal, closeLegal,
  checkForUpdates, enableNotifications, enablePushNotifications,
  deleteNote, deleteAlarm, deleteFeedback, exportMonthExcel,
  renderAdminUsers, exportAdminUsers
});
