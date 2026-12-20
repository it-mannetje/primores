/* ═══════════════════════════════════════════════════════
   Canon Primores — Tijdlijn renderer
   ═══════════════════════════════════════════════════════ */

(function () {
  'use strict';

  // Range of the ruler; widened after loading so no event falls outside the canvas.
  let START_YEAR     = 1965;
  let END_YEAR       = new Date().getFullYear() + 1;
  const CARD_W       = 152;
  const CARD_GAP     = 6;
  const LANE_H_P     = 200;   // Primores lane height
  const LANE_H       = 165;   // person lane height
  const ROW_H        = 155;   // height per event row within a lane
  const RULER_H      = 36;
  const LEFT_PAD     = 16;

  const MONTHS_NL = ['jan','feb','mrt','apr','mei','jun','jul','aug','sep','okt','nov','dec'];

  let pxPerYear = 110;
  let allEvents = [];
  // Which people are shown. 'all' = everyone. Shareable via ?persoon=Eric,Paul (use "primores" for the general lane).
  const KNOWN_PERSONS = new Set([...MEMBERS.map(m => m.name), 'primores']);
  let visiblePersons = (() => {
    const wanted = (new URLSearchParams(location.search).get('persoon') || '')
      .split(',').map(s => s.trim()).filter(s => KNOWN_PERSONS.has(s));
    return wanted.length ? new Set(wanted) : new Set(['all']);
  })();
  let membersWithEvents = new Set();

  // ── DOM refs ──────────────────────────────────────────
  const tlScroll  = document.getElementById('tlScroll');
  const tlLabels  = document.getElementById('tlLabels');
  const tlRuler   = document.getElementById('tlRuler');
  const tlCanvas  = document.getElementById('tlCanvas');
  const tlScrubber   = document.getElementById('tlScrubber');
  const modal     = document.getElementById('eventModal');
  const modalContent = document.getElementById('modalContent');
  const modalClose   = document.getElementById('modalClose');

  // ── Utilities ─────────────────────────────────────────

  function dateToX(year, month, day) {
    const y = (year  - START_YEAR);
    const m = month ? (month - 1) / 12 : 0;
    const d = day   ? (day - 1)   / 365 : 0;
    return LEFT_PAD + (y + m + d) * pxPerYear;
  }

  function totalWidth() {
    return LEFT_PAD + (END_YEAR - START_YEAR + 1) * pxPerYear + LEFT_PAD;
  }

  function formatShortDate(year, month, day) {
    let s = String(year);
    if (month) s = MONTHS_NL[month - 1] + ' ' + s;
    if (day)   s = day + ' ' + s;
    return s;
  }

  // ── Row assignment (collision avoidance) ──────────────

  function assignRows(events) {
    const rows = [];  // rows[r] = last occupied endX
    for (const ev of events) {
      const x = dateToX(ev.date_year, ev.date_month, ev.date_day);
      let row = rows.findIndex(endX => x >= endX + CARD_GAP);
      if (row === -1) { row = rows.length; rows.push(0); }
      rows[row] = x + CARD_W;
      ev._x   = x;
      ev._row = row;
    }
    return events;
  }

  // ── Ruler ─────────────────────────────────────────────

  function buildRuler() {
    tlRuler.innerHTML = '';
    tlRuler.style.width = totalWidth() + 'px';

    for (let y = START_YEAR; y <= END_YEAR; y++) {
      const x = dateToX(y, null, null);
      const isDec  = y % 10 === 0;
      const is5    = y % 5  === 0;
      const cls    = isDec ? 'decade' : is5 ? '5year' : 'year';
      const showLbl = isDec || (is5 && pxPerYear >= 70) || (pxPerYear >= 130);

      const tick = document.createElement('div');
      tick.className = `ruler-tick ruler-tick--${cls}`;
      tick.style.left = x + 'px';

      const line = document.createElement('div');
      line.className = 'ruler-line';
      tick.appendChild(line);

      if (showLbl || isDec) {
        const lbl = document.createElement('span');
        lbl.className = 'ruler-tick-label';
        lbl.textContent = y;
        tick.appendChild(lbl);
      }

      tlRuler.appendChild(tick);
    }
  }

  // ── Gridlines on canvas ───────────────────────────────

  function buildGridlines(canvasH) {
    document.querySelectorAll('.tl-gridline').forEach(el => el.remove());

    for (let y = START_YEAR; y <= END_YEAR; y++) {
      const x = dateToX(y, null, null);
      const isDec = y % 10 === 0;
      const is5   = y % 5  === 0;
      if (!isDec && !is5 && pxPerYear < 50) continue;
      const cls = isDec ? 'decade' : is5 ? '5year' : 'year';

      const line = document.createElement('div');
      line.className = `tl-gridline tl-gridline--${cls}`;
      line.style.cssText = `left:${x}px; height:${canvasH}px;`;
      tlCanvas.appendChild(line);
    }
  }

  // ── Lane height calculation ────────────────────────────

  function laneHeight(events, baseH, rowH) {
    if (!events.length) return baseH;
    const maxRow = Math.max(...events.map(e => e._row));
    return Math.max(baseH, (maxRow + 1) * rowH + 10);
  }

  // ── Render all lanes ──────────────────────────────────

  function render() {
    const w = totalWidth();

    // Primores events
    const primoresEvs = allEvents.filter(e => e.is_primores).sort(sortByDate);
    assignRows(primoresEvs);

    // All person events visible under current filter, laid out as one flat pool
    const personEvs = allEvents
      .filter(e => !e.is_primores && membersWithEvents.has(e.person_name))
      .filter(e => visiblePersons.has('all') || visiblePersons.has(e.person_name))
      .sort(sortByDate);
    assignRows(personEvs);

    const primH   = laneHeight(primoresEvs, LANE_H_P, ROW_H);
    const personH = laneHeight(personEvs, LANE_H, ROW_H);
    const primoresHidden = !visiblePersons.has('all') && !visiblePersons.has('primores');
    const totalH  = (primoresHidden ? 0 : primH) + (personEvs.length ? personH : 0);

    tlCanvas.style.width  = w + 'px';
    tlCanvas.style.height = Math.max(totalH, LANE_H) + 'px';

    buildRuler();
    buildGridlines(Math.max(totalH, LANE_H));

    // Render Primores lane
    const primLane = document.getElementById('lane-Primores');
    primLane.style.width   = w + 'px';
    primLane.style.height  = primH + 'px';
    primLane.style.display = primoresHidden ? 'none' : '';
    primLane.innerHTML = '';
    primoresEvs.forEach(ev => primLane.appendChild(makeCard(ev, true)));

    // Render all person events in one flat lane
    const flatLane = document.getElementById('lane-flat');
    flatLane.style.width   = w + 'px';
    flatLane.style.height  = personH + 'px';
    flatLane.style.display = personEvs.length ? '' : 'none';
    flatLane.innerHTML = '';
    personEvs.forEach(ev => flatLane.appendChild(makeCard(ev, false)));

    syncLabelScroll();
    buildScrubber();
  }

  function sortByDate(a, b) {
    if (a.date_year  !== b.date_year)                 return a.date_year  - b.date_year;
    if ((a.date_month||0) !== (b.date_month||0))      return (a.date_month||0) - (b.date_month||0);
    return (a.date_day||0) - (b.date_day||0);
  }

  // ── Make event card ───────────────────────────────────

  function makeCard(ev, isPrimores) {
    const top  = ev._row * ROW_H + 8;
    const card = document.createElement('div');
    card.className = isPrimores ? 'tl-event tl-event--primores' : 'tl-event';
    card.style.cssText = `left:${ev._x}px; top:${top}px; --mc:${safeColor(ev.color)}`;
    card.setAttribute('tabindex', '0');
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', ev.title);

    const dateStr = formatShortDate(ev.date_year, ev.date_month, ev.date_day);
    const avatarInner = ev.avatar_url
      ? `<img src="${esc(ev.avatar_url)}" alt="${esc(ev.person_name)}">`
      : esc(ev.person_name[0]);

    card.innerHTML = `
      <div class="tl-corner-avatar" style="--mc:${safeColor(ev.color)}">${avatarInner}</div>
      <div class="tl-event-date">${esc(dateStr)}</div>
      ${ev.photo_url ? `<img class="tl-event-img" src="${esc(ev.photo_url)}" alt="" loading="lazy">` : ''}
      <div class="tl-event-title">${esc(ev.title)}</div>
    `;

    card.addEventListener('click',  () => openModal(ev));
    card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') openModal(ev); });
    return card;
  }

  // ── Modal ─────────────────────────────────────────────

  bindEventModal(modalContent);

  function openModal(ev) {
    modalContent.innerHTML = eventModalHtml(ev);
    modal.hidden = false;
    document.getElementById('modalClose').focus();
  }

  function closeModal() { modal.hidden = true; }

  modalClose.addEventListener('click', closeModal);
  modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

  // ── Scrubber / mini-map navigator ────────────────────

  function buildScrubber() {
    const W = tlScrubber.clientWidth;
    if (W === 0) return;
    const tW = totalWidth();

    tlScrubber.innerHTML = '';

    // Decade / 5-year ticks + labels
    for (let y = START_YEAR; y <= END_YEAR; y++) {
      if (y % 5 !== 0) continue;
      const x = dateToX(y, null, null) / tW * W;
      const isDec = y % 10 === 0;

      const tick = document.createElement('div');
      tick.className = 'tl-scrub-tick' + (isDec ? ' tl-scrub-tick--decade' : '');
      tick.style.left = x + 'px';
      tlScrubber.appendChild(tick);

      if (isDec || (y % 5 === 0 && pxPerYear >= 80)) {
        const lbl = document.createElement('span');
        lbl.className = 'tl-scrub-label';
        lbl.style.left = x + 'px';
        lbl.textContent = y;
        tlScrubber.appendChild(lbl);
      }
    }

    // Event dots — one dot per event, colored by person
    allEvents.forEach(ev => {
      const x = dateToX(ev.date_year, ev.date_month, ev.date_day) / tW * W;
      const dot = document.createElement('div');
      dot.className = 'tl-scrub-dot';
      dot.style.left = x + 'px';
      dot.style.background = ev.is_primores ? '#B91C1C' : ev.color;
      tlScrubber.appendChild(dot);
    });

    // Viewport indicator (added last so it sits on top)
    const vp = document.createElement('div');
    vp.className = 'tl-scrub-viewport';
    tlScrubber.appendChild(vp);
    updateScrubberViewport();
  }

  function updateScrubberViewport() {
    const vp = tlScrubber.querySelector('.tl-scrub-viewport');
    if (!vp) return;
    const W  = tlScrubber.clientWidth;
    const tW = totalWidth();
    const left  = tlScroll.scrollLeft / tW * W;
    const width = Math.min(tlScroll.clientWidth / tW * W, W);
    vp.style.left  = left + 'px';
    vp.style.width = width + 'px';
  }

  // Click or drag to navigate
  (function () {
    let dragging = false;

    function scrubTo(clientX) {
      const rect  = tlScrubber.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      tlScroll.scrollLeft = ratio * totalWidth() - tlScroll.clientWidth / 2;
    }

    tlScrubber.addEventListener('mousedown', e => {
      dragging = true;
      scrubTo(e.clientX);
    });
    document.addEventListener('mousemove', e => {
      if (dragging) scrubTo(e.clientX);
    });
    document.addEventListener('mouseup', () => { dragging = false; });

    // Touch support
    tlScrubber.addEventListener('touchstart', e => {
      dragging = true;
      scrubTo(e.touches[0].clientX);
    }, { passive: true });
    document.addEventListener('touchmove', e => {
      if (dragging) scrubTo(e.touches[0].clientX);
    }, { passive: true });
    document.addEventListener('touchend', () => { dragging = false; });
  })();

  window.addEventListener('resize', () => { buildScrubber(); });

  // ── Scroll sync (labels ↔ timeline) ───────────────────

  function syncLabelScroll() {
    if (tlLabels) tlLabels.scrollTop = tlScroll.scrollTop;
  }

  tlScroll.addEventListener('scroll', () => {
    if (tlLabels) tlLabels.scrollTop = tlScroll.scrollTop;
    updateScrubberViewport();
  });

  // ── Zoom ──────────────────────────────────────────────

  document.getElementById('zoomIn').addEventListener('click', () => {
    pxPerYear = Math.min(pxPerYear * 1.3, 600);
    render();
  });

  document.getElementById('zoomOut').addEventListener('click', () => {
    pxPerYear = Math.max(pxPerYear / 1.3, 30);
    render();
  });

  document.getElementById('zoomReset').addEventListener('click', () => {
    pxPerYear = 110;
    render();
  });

  // ── Avatar filter ─────────────────────────────────────

  function updateAvatarStates() {
    document.querySelectorAll('.avatar-chip').forEach(chip => {
      const person = chip.dataset.person;
      const active = visiblePersons.has('all') || visiblePersons.has(person);
      chip.classList.toggle('active',   active);
      chip.classList.toggle('inactive', !active);
      chip.setAttribute('aria-pressed', String(active));
    });

    // Status line + shareable URL
    const status = document.getElementById('filterStatus');
    const all = visiblePersons.has('all');
    if (status) {
      status.hidden = all;
      if (!all) {
        const names = [...visiblePersons].map(p => p === 'primores' ? 'Primores' : p);
        status.querySelector('.filter-status-names').textContent = names.join(', ');
      }
    }
    const url = new URL(location.href);
    if (all) url.searchParams.delete('persoon');
    else url.searchParams.set('persoon', [...visiblePersons].join(','));
    history.replaceState(null, '', url);
  }

  document.getElementById('avatarFilter').addEventListener('click', e => {
    const chip = e.target.closest('.avatar-chip');
    if (!chip) return;
    const person = chip.dataset.person;

    // Click = show only this person. Click more people to compare them; click a shown person to drop them.
    if (person === 'all') {
      visiblePersons = new Set(['all']);
    } else if (visiblePersons.has('all')) {
      visiblePersons = new Set([person]);
    } else {
      if (visiblePersons.has(person)) visiblePersons.delete(person);
      else visiblePersons.add(person);
      if (visiblePersons.size === 0) visiblePersons = new Set(['all']);
    }

    updateAvatarStates();
    render();
    focusOnVisible(true);
  });

  document.getElementById('filterReset')?.addEventListener('click', () => {
    visiblePersons = new Set(['all']);
    updateAvatarStates();
    render();
    focusOnVisible(true);
  });
  updateAvatarStates();

  // ── Scroll to current era ─────────────────────────────

  function scrollToYear(year) {
    const x = dateToX(year, null, null);
    tlScroll.scrollLeft = Math.max(0, x - tlScroll.clientWidth / 2);
  }



  // Bring the shown events into view: centre them when they fit on screen, otherwise start at the earliest one.
  function focusOnVisible(smooth) {
    const shown = allEvents.filter(e => e.is_primores
      ? (visiblePersons.has('all') || visiblePersons.has('primores'))
      : (visiblePersons.has('all') || visiblePersons.has(e.person_name)));
    if (!shown.length) return;
    const view = tlScroll.clientWidth;
    // Showing everyone: start at the first Primores event (a lone early member event would leave a blank screen).
    if (visiblePersons.has('all')) {
      const prim = shown.filter(e => e.is_primores).map(e => dateToX(e.date_year, e.date_month, e.date_day));
      const first = prim.length ? Math.min(...prim) : Math.min(...shown.map(e => dateToX(e.date_year, e.date_month, e.date_day)));
      tlScroll.scrollTo({ left: Math.max(0, first - 100), behavior: smooth ? 'smooth' : 'auto' });
      return;
    }
    const xs = shown.map(e => dateToX(e.date_year, e.date_month, e.date_day));
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const left = (maxX - minX) < view - 240
      ? (minX + maxX) / 2 - view / 2     // fits: centre the group
      : minX - 120;                       // too wide: start at the earliest event
    tlScroll.scrollTo({ left: Math.max(0, left), behavior: smooth ? 'smooth' : 'auto' });
  }

  // ── Load & init ───────────────────────────────────────

  fetch('/api/events')
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(data => {
      allEvents = data;
      if (allEvents.length) {
        const years = allEvents.map(e => e.date_year);
        START_YEAR = Math.min(START_YEAR, Math.floor(Math.min(...years) / 5) * 5);
        END_YEAR   = Math.max(END_YEAR, Math.max(...years) + 1);
      }
      membersWithEvents = new Set(allEvents.filter(e => !e.is_primores).map(e => e.person_name));
      document.querySelectorAll('.avatar-chip[data-person]').forEach(chip => {
        const p = chip.dataset.person;
        if (p !== 'all' && p !== 'primores' && !membersWithEvents.has(p)) {
          chip.style.display = 'none';
        }
      });
      render();
      // Start on the shown events (all of them, or the people in ?persoon=)
      if (allEvents.length) focusOnVisible(false);
      else scrollToYear(1990);
    })
    .catch(err => {
      console.error('Kon evenementen niet laden:', err);
      const msg = document.createElement('p');
      msg.className = 'tl-load-error';
      msg.style.cssText = 'padding:2rem;color:#B91C1C';
      msg.textContent = 'De tijdlijn kon niet worden geladen. Ververs de pagina om het opnieuw te proberen.';
      tlCanvas.appendChild(msg);
    });

})();
