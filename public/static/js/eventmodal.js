// Shared event modal content for the timeline, map and overview pages.
// Depends on safe.js (esc, safeUrl, safeColor, escMultiline).
(function () {
  const MONTHS = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];

  window.formatLongDate = function (year, month, day) {
    let s = String(year);
    if (month) s = MONTHS[month - 1] + ' ' + s;
    if (day) s = day + ' ' + s;
    return s;
  };

  // Main photo plus a row of thumbnails when the event has more than one photo.
  function galleryHtml(ev) {
    const photos = (ev.photos && ev.photos.length ? ev.photos : ev.photo_url ? [ev.photo_url] : []);
    if (!photos.length) return '';
    const main = `<div class="modal-photo-wrap"><img class="modal-photo" data-gallery-main data-photos="${esc(JSON.stringify(photos))}" data-title="${esc(ev.title)}" src="${esc(photos[0])}" alt="${esc(ev.title)}">` +
      `${photos.length > 1 ? `<span class="modal-photo-count">⤢ ${photos.length} foto's</span>` : ''}</div>`;
    if (photos.length === 1) return main;
    const thumbs = photos.map((p, i) =>
      `<button type="button" class="modal-thumb${i === 0 ? ' active' : ''}" data-gallery-src="${esc(p)}" aria-label="Foto ${i + 1} van ${photos.length}">` +
      `<img src="${esc(p)}" alt="" loading="lazy"></button>`).join('');
    return `<div class="modal-gallery">${main}<div class="modal-thumbs">${thumbs}</div></div>`;
  }

  window.eventModalHtml = function (ev) {
    const dateStr = formatLongDate(ev.date_year, ev.date_month, ev.date_day);
    const link = safeUrl(ev.url);
    return `
      <div class="modal-person" style="color:${esc(safeColor(ev.color))}">${esc(ev.person_name || 'Primores')}</div>
      <h2 class="modal-title">${esc(ev.title)}</h2>
      <div class="modal-date">${ev.location_name ? `📍 ${esc(ev.location_name)} &nbsp;·&nbsp; ` : ''}${esc(dateStr)}</div>
      ${galleryHtml(ev)}
      ${ev.description ? `<p class="modal-desc">${escMultiline(ev.description)}</p>` : ''}
      ${link ? `<a class="modal-url" href="${esc(link)}" target="_blank" rel="noopener noreferrer">🔗 Meer informatie</a>` : ''}
    `;
  };

  // Click a thumbnail to show that photo large; click the large photo to open it full screen (swipe on a phone).
  // Call once per modal container.
  window.bindEventModal = function (container) {
    container.addEventListener('click', (e) => {
      const big = e.target.closest('[data-gallery-main]');
      if (big && window.openPhotoViewer) {
        let photos = [];
        try { photos = JSON.parse(big.dataset.photos || '[]'); } catch (_) {}
        const i = Math.max(0, photos.indexOf(big.getAttribute('src')));
        window.openPhotoViewer(photos.map((url) => ({ url, title: big.dataset.title })), i);
        return;
      }
      const btn = e.target.closest('[data-gallery-src]');
      if (!btn) return;
      const main = container.querySelector('[data-gallery-main]');
      if (main) main.src = btn.dataset.gallerySrc;
      container.querySelectorAll('.modal-thumb').forEach((t) => t.classList.toggle('active', t === btn));
    });
  };
})();
