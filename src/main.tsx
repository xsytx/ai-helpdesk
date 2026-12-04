import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import { AppProviders } from "@/app/providers";
import { router } from "@/app/router";
import { cleanupLegacyStorage } from "@/shared/lib/legacyStorage";
// Inter is bundled with the app (no Google Fonts request); the browser only
// downloads the alphabet subsets a page actually uses (Latin, Cyrillic incl. Kazakh).
import "@fontsource-variable/inter";
import "@/styles/globals.css";

cleanupLegacyStorage();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>
  </StrictMode>,
);

// The boot screen (index.html) covers the page until the app has drawn its
// first frame, then fades out (boot.css) and is removed.
requestAnimationFrame(() =>
  requestAnimationFrame(() => {
    const boot = document.getElementById("boot");
    if (!boot) return;
    boot.classList.add("out");
    setTimeout(() => boot.remove(), 300);
  }),
);

// The service worker only shows public/offline.html when a page can't load
// (no internet); see public/sw.js. Not in `npm run dev` (Vite's own reloads).
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}
