// ChrosnoGlassPro — Firebase Cloud Messaging (push en segundo plano).
// Solo se registra cuando miller pegue la clave VAPID pública en app.js.
// La configuración web de Firebase es pública; nunca pongas aquí una
// clave secreta, una cuenta de servicio ni el secreto de Turnstile.
importScripts("https://www.gstatic.com/firebasejs/13.5.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging-compat.js");

// Misma configuración web pública del proyecto chronoglasspro.
const firebaseConfig = {
  apiKey: "AIzaSyDtMr0EvSFB9mTswByNOVbs16jZNQmbLCw",
  authDomain: "chronoglasspro.firebaseapp.com",
  projectId: "chronoglasspro",
  storageBucket: "chronoglasspro.firebasestorage.app",
  messagingSenderId: "927073895590",
  appId: "1:927073895590:web:e198a2fcdd917052672067"
};

if (!firebaseConfig.apiKey.startsWith("TU_")) {
  firebase.initializeApp(firebaseConfig);
  const messaging = firebase.messaging();
  messaging.onBackgroundMessage((payload) => {
    const title = payload.notification?.title || "ChrosnoGlassPro";
    self.registration.showNotification(title, {
      body: payload.notification?.body || "",
      icon: "./icon-192.png",
      badge: "./icon-192.png",
      data: payload.data || {}
    });
  });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(clients.openWindow("./"));
});
