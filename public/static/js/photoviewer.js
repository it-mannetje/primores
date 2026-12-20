// Full-screen photo viewer. Swipe sideways on a phone (no arrows); arrows and keyboard on desktop.
//   openPhotoViewer([{ url, title, sub, href }], startIndex)
// Depends on safe.js (safeUrl).
(function () {
  let root = null, track = null, counter = null, caption = null, items = [], index = 0, openState = false, ticking = false;

  function build() {
    root = document.createElement('div');
    root.className = 'pv';
    root.hidden = true;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', "Foto's");
    root.innerHTML =
      '<div class="pv-top"><span class="pv-counter"></span>' +
      '<button type="button" class="pv-close" aria-label="Sluiten">✕</button></div>' +
      '<div class="pv-track"></div>' +
      '<button type="button" class="pv-arrow pv-prev" aria-label="Vorige foto">‹</button>' +
      '<button type="button" class="pv-arrow pv-next" aria-label="Volgende foto">›</button>' +
      '<div class="pv-caption"></div>';
    document.body.appendChild(root);
    track = root.querySelector('.pv-track');
    counter = root.querySelector('.pv-counter');
    caption = root.querySelector('.pv-caption');
    root.querySelector('.pv-close').addEventListener('click', () => close(true));
    root.querySelector('.pv-prev').addEventListener('click', () => go(index - 1));
    root.querySelector('.pv-next').addEventListener('click', () => go(index + 1));
    track.addEventListener('scroll', () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        const i = Math.round(track.scrollLeft / track.clientWidth);
        if (i !== index) { index = i; update(); }
      });
    }, { passive: true });
    // Tap on the dark background closes; tapping the photo itself does not.
    track.addEventListener('click', (e) => { if (e.target.classList.contains('pv-slide')) close(true); });
    document.addEventListener('keydown', (e) => {
      if (!openState) return;
      if (e.key === 'Escape') { e.stopImmediatePropagation(); close(true); }
      else if (e.key === 'ArrowLeft') go(index - 1);
      else if (e.key === 'ArrowRight') go(index + 1);
    }, true);
    // The phone's back button closes the viewer instead of leaving the page.
    window.addEventListener('popstate', () => { if (openState) close(false); });
  }

  function update() {
    counter.textContent = items.length > 1 ? (index + 1) + ' / ' + items.length : '';
    const it = items[index] || {};
    caption.textContent = '';
    if (it.title) {
      const href = it.href ? safeUrl(it.href) : '';
      const t = document.createElement(href ? 'a' : 'strong');
      if (href) t.href = href;
      t.textContent = it.title;
      caption.append(t);
    }
    if (it.sub) { const s = document.createElement('span'); s.textContent = it.sub; caption.append(s); }
    root.querySelector('.pv-prev').hidden = index <= 0;
    root.querySelector('.pv-next').hidden = index >= items.length - 1;
  }

  function go(i) {
    i = Math.max(0, Math.min(items.length - 1, i));
    track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
  }

  function close(fromUi) {
    if (!openState) return;
    openState = false;
    root.hidden = true;
    document.documentElement.classList.remove('pv-open');
    track.textContent = '';
    if (fromUi && history.state && history.state.pv) history.back();
  }

  window.openPhotoViewer = function (list, start) {
    if (!list || !list.length) return;
    if (!root) build();
    items = list;
    index = Math.max(0, Math.min(list.length - 1, start || 0));
    track.textContent = '';
    list.forEach((it, i) => {
      const slide = document.createElement('div');
      slide.className = 'pv-slide';
      const img = document.createElement('img');
      img.src = it.url;
      img.alt = it.title || '';
      img.draggable = false;
      if (Math.abs(i - index) > 1) img.loading = 'lazy';
      slide.appendChild(img);
      track.appendChild(slide);
    });
    root.hidden = false;
    openState = true;
    document.documentElement.classList.add('pv-open');
    history.pushState({ pv: 1 }, '');
    track.scrollLeft = index * track.clientWidth;
    update();
    root.querySelector('.pv-close').focus({ preventScroll: true });
  };
})();
