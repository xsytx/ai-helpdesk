// The offline page (offline.html): its texts in the site's language, and
// "Try again" / coming back online reloads the page that was asked for.
(function () {
  var TEXTS = {
    en: { lang: "en", title: "No internet connection", text: "Check your Wi-Fi or mobile data and try again.", retry: "Try again" },
    ru: { lang: "ru", title: "Нет подключения к интернету", text: "Проверьте Wi-Fi или мобильный интернет и попробуйте снова.", retry: "Попробовать снова" },
    kz: { lang: "kk", title: "Интернетке қосылу жоқ", text: "Wi-Fi немесе мобильді интернетті тексеріп, қайталап көріңіз.", retry: "Қайталау" },
  };
  var locale = "en";
  try {
    var stored = localStorage.getItem("ai_helpdesk_locale");
    if (stored === "ru" || stored === "kz") locale = stored;
  } catch (e) {}
  var t = TEXTS[locale];
  document.documentElement.lang = t.lang;
  document.title = t.title + " · SDU Helpdesk";
  document.getElementById("title").textContent = t.title;
  document.getElementById("text").textContent = t.text;
  var retry = document.getElementById("retry");
  retry.textContent = t.retry;
  retry.addEventListener("click", function () {
    location.reload();
  });
  window.addEventListener("online", function () {
    location.reload();
  });
})();
