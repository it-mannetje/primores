// Helpers for building HTML from user-supplied data (event titles, names, URLs...).
// Always pass user data through esc() / safeUrl() / safeColor() before putting it in innerHTML.
(function () {
  const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  window.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ENTITIES[c]);
  // Only http(s) links; anything else (javascript:, data:, ...) becomes ''. Empty or missing values stay empty
  // (resolving them against the page address would otherwise turn them into a link to the current page).
  window.safeUrl = (u) => {
    if (u == null || String(u).trim() === '') return '';
    try {
      const x = new URL(u, location.href);
      return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : '';
    } catch (_) { return ''; }
  };
  window.safeColor = (c) => (/^#[0-9a-fA-F]{3,8}$/.test(c || '') ? c : '#B91C1C');
  // Escaped text with line breaks preserved.
  window.escMultiline = (s) => window.esc(s).replace(/\r?\n/g, '<br>');
})();
