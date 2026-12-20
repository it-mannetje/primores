/* Canon Primores — app installation (PWA) */

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('Service worker niet geregistreerd:', err));
  });
}

(function () {
  const btn = document.getElementById('installBtn');
  const iosHint = document.getElementById('iosHint');
  if (!btn || !iosHint) return;
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone) return;

  // Chrome / Edge / Android: offer the install prompt.
  let deferred = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    btn.hidden = false;
  });
  btn.addEventListener('click', async () => {
    if (!deferred) return;
    deferred.prompt();
    await deferred.userChoice;
    deferred = null;
    btn.hidden = true;
  });
  window.addEventListener('appinstalled', () => { btn.hidden = true; });

  // iPhone / iPad Safari has no install prompt: show how to do it by hand.
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
                (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIos) iosHint.hidden = false;
})();
