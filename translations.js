/* ChrosnoGlassPro — traducciones de la interfaz.
   Este archivo faltaba en el ZIP y su carga daba error 404. */
(function () {
  var I18N = {
    es: { install_app: "Descargar App", auth_subtitle: "Plataforma Segura Multi-Dispositivo", btn_logout: "Salir", kpi_hours: "Horas Trabajadas (Mes)", kpi_total_pay: "Pago Total del Mes", kpi_avg: "Tarifa Promedio / Hora", btn_download_month: "CSV", tab_calendar: "Calendario & Registro", tab_notes: "Bloc de Notas", tab_alarms: "Alarmas & App Móvil" },
    en: { install_app: "Download App", auth_subtitle: "Secure Multi-Device Platform", btn_logout: "Log out", kpi_hours: "Hours Worked (Month)", kpi_total_pay: "Total Pay This Month", kpi_avg: "Average Rate / Hour", btn_download_month: "CSV", tab_calendar: "Calendar & Log", tab_notes: "Notes", tab_alarms: "Alarms & Mobile App" },
    de: { install_app: "App herunterladen", auth_subtitle: "Sichere Multi-Geräte-Plattform", btn_logout: "Abmelden", kpi_hours: "Arbeitsstunden (Monat)", kpi_total_pay: "Gesamtlohn des Monats", kpi_avg: "Durchschnittssatz / Stunde", btn_download_month: "CSV", tab_calendar: "Kalender & Erfassung", tab_notes: "Notizen", tab_alarms: "Alarme & Mobile App" },
    uk: { install_app: "Завантажити застосунок", auth_subtitle: "Безпечна багатопристроєва платформа", btn_logout: "Вийти", kpi_hours: "Відпрацьовані години (місяць)", kpi_total_pay: "Загальна оплата за місяць", kpi_avg: "Середня ставка / година", btn_download_month: "CSV", tab_calendar: "Календар і облік", tab_notes: "Нотатки", tab_alarms: "Будильники та мобільний застосунок" },
    ru: { install_app: "Скачать приложение", auth_subtitle: "Безопасная многоплатформенная система", btn_logout: "Выйти", kpi_hours: "Отработанные часы (месяц)", kpi_total_pay: "Итого за месяц", kpi_avg: "Средняя ставка / час", btn_download_month: "CSV", tab_calendar: "Календарь и учёт", tab_notes: "Заметки", tab_alarms: "Будильники и мобильное приложение" },
    pl: { install_app: "Pobierz aplikację", auth_subtitle: "Bezpieczna platforma wielourządzeniowa", btn_logout: "Wyloguj", kpi_hours: "Przepracowane godziny (miesiąc)", kpi_total_pay: "Wypłata za miesiąc", kpi_avg: "Średnia stawka / godzina", btn_download_month: "CSV", tab_calendar: "Kalendarz i rejestr", tab_notes: "Notatnik", tab_alarms: "Alarmy i aplikacja mobilna" },
    hi: { install_app: "ऐप डाउनलोड करें", auth_subtitle: "सुरक्षित मल्टी-डिवाइस प्लेटफ़ॉर्म", btn_logout: "लॉग आउट", kpi_hours: "काम के घंटे (महीना)", kpi_total_pay: "महीने का कुल वेतन", kpi_avg: "औसत दर / घंटा", btn_download_month: "CSV", tab_calendar: "कैलेंडर और रिकॉर्ड", tab_notes: "नोट्स", tab_alarms: "अलार्म और मोबाइल ऐप" }
  };

  function changeLanguage(lang) {
    var dict = I18N[lang] || I18N.es;
    document.querySelectorAll("[data-i18n]").forEach(function (el) {
      var key = el.getAttribute("data-i18n");
      if (dict[key]) el.textContent = dict[key];
    });
    document.documentElement.lang = I18N[lang] ? lang : "es";
    try { localStorage.setItem("cg_lang", document.documentElement.lang); } catch (e) {}
    var sel = document.getElementById("lang-selector");
    if (sel) sel.value = document.documentElement.lang;
  }

  window.changeLanguage = changeLanguage;
  document.addEventListener("DOMContentLoaded", function () {
    var saved = "es";
    try { saved = localStorage.getItem("cg_lang") || "es"; } catch (e) {}
    changeLanguage(saved);
  });
})();
